"""
鑑定文の読み上げを、この PC のスピーカーで鳴らす (理由: docs/adr/0051-server-side-speech-playback.md)。

ブラウザで鳴らすと、ページで一度もキー・クリックが無いうちは自動再生の制限で止められる。
声だけで鑑定すると必ず止められるため、画面をこの PC で開いているときはサーバが鳴らす。

- macOS は afplay、Windows は winsound で鳴らす。どちらも鳴らすその時点の OS の既定の
  出力先を使う (起動後にイヤホンやグラスへ切り替えても追従する)。sounddevice
  (PortAudio) は起動時の機器の一覧を使い続けるので使わない。
- 読み上げは同時に 1 つだけ。新しい読み上げ・止める指示が来たら、前のものは止める。
- 合成に時間がかかる間に止められた読み上げは鳴らさない (begin で受け取った番号で判定)。
"""
from __future__ import annotations

import io
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import wave


class PlaybackUnavailable(Exception):
    """この環境ではサーバで鳴らせない (macOS・Windows 以外、afplay が無い等)。"""


class _Afplay:
    """macOS 同梱の afplay で鳴らす。止めるときはプロセスを終わらせる。"""

    def start(self, wav: bytes):
        path = _write_temp(wav)
        proc = subprocess.Popen(
            ["afplay", path],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        # 鳴り終わったら (止められても) 一時ファイルを消す
        threading.Thread(target=_remove_after, args=(proc, path), daemon=True).start()
        return proc

    def stop(self, proc) -> None:
        if proc.poll() is None:
            proc.terminate()


class _Winsound:
    """Windows 標準の winsound で鳴らす。メモリからの非同期再生はできないので一時ファイルを使う。"""

    def start(self, wav: bytes):
        import winsound

        path = _write_temp(wav)
        winsound.PlaySound(path, winsound.SND_FILENAME | winsound.SND_ASYNC | winsound.SND_NODEFAULT)
        return path

    def stop(self, path) -> None:
        import winsound

        winsound.PlaySound(None, 0)   # 鳴っている音を止める
        _remove(path)


def join_wavs(parts: list[bytes], gap_sec: float = 0.2) -> bytes:
    """
    同じ形式の WAV を、間に無音を挟んで 1 つにつなぐ (戦闘力の数値と反応の台詞を 1 回で鳴らす用)。

    形式 (チャンネル数・幅・周波数) が最初の 1 本と違うものは読み飛ばす。
    つなげるものが無ければ ValueError。
    """
    params = None
    frames: list[bytes] = []
    for raw in parts:
        try:
            with wave.open(io.BytesIO(raw), "rb") as w:
                p = w.getparams()
                key = (p.nchannels, p.sampwidth, p.framerate)
                if params is None:
                    params = key
                elif key != params:
                    continue
                if frames:
                    n = int(params[2] * gap_sec) * params[0] * params[1]
                    frames.append(b"\x00" * n)
                frames.append(w.readframes(w.getnframes()))
        except (wave.Error, EOFError):
            continue
    if params is None:
        raise ValueError("つなげる音声がありません")
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(params[0])
        w.setsampwidth(params[1])
        w.setframerate(params[2])
        w.writeframes(b"".join(frames))
    return out.getvalue()


def _write_temp(wav: bytes) -> str:
    fd, path = tempfile.mkstemp(prefix="xranalyze-speak-", suffix=".wav")
    with os.fdopen(fd, "wb") as f:
        f.write(wav)
    return path


def _remove(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass


def _remove_after(proc, path: str) -> None:
    proc.wait()
    _remove(path)


def _default_backend():
    """この OS で使える鳴らし方。無ければ None。"""
    if sys.platform == "darwin" and shutil.which("afplay"):
        return _Afplay()
    if sys.platform == "win32":
        try:
            import winsound  # noqa: F401
        except ImportError:
            return None
        return _Winsound()
    return None


class Player:
    """
    読み上げを 1 つずつ鳴らす。

    使い方は begin() で番号を受け取り、音声を用意してから play(音声, 番号)。用意している
    間に begin() / stop() が呼ばれていれば、その番号は古くなり play しても鳴らさない。
    backend は試験で本物の代わりを差し込むための口。
    """

    def __init__(self, backend=None):
        self._backend = backend if backend is not None else _default_backend()
        self._lock = threading.Lock()
        self._gen = 0
        self._current = None

    @property
    def available(self) -> bool:
        return self._backend is not None

    def begin(self) -> int:
        """新しい読み上げを始める。鳴っているものは止め、この読み上げの番号を返す。"""
        with self._lock:
            self._gen += 1
            self._stop_locked()
            return self._gen

    def stop(self) -> None:
        """鳴っているものを止め、用意中の読み上げも鳴らさないようにする。"""
        self.begin()

    def play(self, wav: bytes, token: int) -> bool:
        """token が今も最新なら鳴らし始めて True。古ければ鳴らさず False。"""
        if self._backend is None:
            raise PlaybackUnavailable("この環境ではサーバで読み上げを鳴らせません")
        with self._lock:
            if token != self._gen:
                return False
            self._stop_locked()
            self._current = self._backend.start(wav)
            return True

    def _stop_locked(self) -> None:
        if self._current is not None:
            try:
                self._backend.stop(self._current)
            except Exception:
                pass
            self._current = None
