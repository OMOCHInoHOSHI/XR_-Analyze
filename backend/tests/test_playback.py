"""
読み上げをサーバで鳴らす (docs/adr/0051-server-side-speech-playback.md) の unit test。

鳴らす手段は偽物に差し替え、順番の判定 (begin の番号) と /speak/play・/speak/stop を
確かめる。macOS では本物の afplay に無音を鳴らさせ、止められることも確かめる。

実行: .venv/bin/python -m pytest
"""
from __future__ import annotations

import os
import shutil
import sys
import threading
import time
import wave
from io import BytesIO

import pytest
from fastapi.testclient import TestClient

from backend import playback
from backend import server


def make_wav(seconds: float = 0.1, framerate: int = 8000) -> bytes:
    """無音の WAV バイト列を作る (試験で鳴らしても音は出ない)。"""
    buf = BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(framerate)
        w.writeframes(b"\x00\x00" * int(seconds * framerate))
    return buf.getvalue()


class FakeBackend:
    """鳴らした音声と止めた回数を記録するだけの鳴らし方。"""

    def __init__(self, fail: Exception | None = None):
        self.started: list[bytes] = []
        self.stopped: list[int] = []
        self.fail = fail

    def start(self, wav: bytes):
        if self.fail is not None:
            raise self.fail
        self.started.append(wav)
        return len(self.started)        # 鳴らしたものの番号を握りとして返す

    def stop(self, handle) -> None:
        self.stopped.append(handle)


# --- Player: 番号による取り消し ---

def test_play_with_the_latest_token_starts():
    be = FakeBackend()
    p = playback.Player(be)
    assert p.play(b"a", p.begin()) is True
    assert be.started == [b"a"]


def test_stop_while_preparing_cancels_the_readout():
    be = FakeBackend()
    p = playback.Player(be)
    token = p.begin()
    p.stop()                             # 合成している間に窓が閉じた
    assert p.play(b"a", token) is False
    assert be.started == []


def test_newer_readout_replaces_the_older_one():
    be = FakeBackend()
    p = playback.Player(be)
    old = p.begin()
    new = p.begin()                      # 合成している間に次の鑑定が来た
    assert p.play(b"old", old) is False
    assert p.play(b"new", new) is True
    assert be.started == [b"new"]


def test_begin_stops_what_is_playing():
    be = FakeBackend()
    p = playback.Player(be)
    p.play(b"a", p.begin())
    p.begin()
    assert be.stopped == [1]


def test_player_without_backend_is_unavailable(monkeypatch):
    monkeypatch.setattr(playback, "_default_backend", lambda: None)
    p = playback.Player()
    assert not p.available
    with pytest.raises(playback.PlaybackUnavailable):
        p.play(b"a", p.begin())


@pytest.mark.skipif(sys.platform != "darwin" or not shutil.which("afplay"),
                    reason="afplay は macOS だけ")
def test_afplay_can_be_stopped_and_cleans_up():
    be = playback._Afplay()
    proc = be.start(make_wav(seconds=3.0))
    path = proc.args[1]
    assert proc.poll() is None and os.path.exists(path)
    be.stop(proc)
    proc.wait(timeout=5)
    deadline = time.time() + 5
    while os.path.exists(path) and time.time() < deadline:
        time.sleep(0.02)
    assert not os.path.exists(path)      # 止めたら一時ファイルも消える


# --- /speak/play と /speak/stop ---

@pytest.fixture
def fake_player(monkeypatch):
    be = FakeBackend()
    monkeypatch.setattr(server, "_player", playback.Player(be))
    monkeypatch.setattr(server, "_speech_audio", lambda req, canceled=None: b"wav:" + req.label.encode())
    return be


BODY = {"label": "cup", "text": "本文"}


def test_speak_play_plays_on_this_pc(fake_player):
    r = TestClient(server.app).post("/speak/play", json=BODY)
    assert r.status_code == 200 and r.json() == {"played": True}
    assert fake_player.started == [b"wav:cup"]


def test_speak_play_skips_a_readout_stopped_while_preparing(fake_player, monkeypatch):
    def stopped_during_synthesis(req):
        server._player.stop()            # 合成している間に /speak/stop が来た
        return b"wav"

    monkeypatch.setattr(server, "_speech_audio", stopped_during_synthesis)
    r = TestClient(server.app).post("/speak/play", json=BODY)
    assert r.json() == {"played": False}
    assert fake_player.started == []


def test_speak_stop_stops_the_readout(fake_player):
    client = TestClient(server.app)
    client.post("/speak/play", json=BODY)
    assert client.post("/speak/stop").status_code == 200
    assert fake_player.stopped == [1]


def test_speak_play_refuses_other_machines(fake_player):
    client = TestClient(server.app, client=("192.168.1.20", 50000))
    assert client.post("/speak/play", json=BODY).status_code == 403
    assert client.post("/speak/stop").status_code == 403
    assert fake_player.started == []


def test_speak_play_is_501_where_it_cannot_play(monkeypatch):
    monkeypatch.setattr(playback, "_default_backend", lambda: None)
    monkeypatch.setattr(server, "_player", playback.Player())
    r = TestClient(server.app).post("/speak/play", json=BODY)
    assert r.status_code == 501          # 画面はブラウザで鳴らす方へ切り替える


def test_speak_play_is_501_when_the_player_fails_to_start(monkeypatch):
    monkeypatch.setattr(server, "_player", playback.Player(FakeBackend(fail=OSError("no afplay"))))
    monkeypatch.setattr(server, "_speech_audio", lambda req, canceled=None: b"wav")
    r = TestClient(server.app).post("/speak/play", json=BODY)
    assert r.status_code == 501


# --- 戦闘力測定の読み上げ (数値 → 反応を 1 本にして鳴らす) ---------------------


def test_join_wavs_concatenates_with_gap():
    a = make_wav(0.1)
    b = make_wav(0.1)
    joined = playback.join_wavs([a, b], gap_sec=0.2)
    with wave.open(BytesIO(joined), "rb") as w:
        assert w.getframerate() == 8000
        # 0.1 + 0.2 (無音) + 0.1 秒
        assert w.getnframes() == int(0.4 * 8000)


def test_join_wavs_skips_other_format_and_broken_data():
    a = make_wav(0.1)
    other_rate = make_wav(0.1, framerate=16000)
    joined = playback.join_wavs([a, other_rate, b"not a wav"])
    with wave.open(BytesIO(joined), "rb") as w:
        assert w.getnframes() == int(0.1 * 8000)


def test_join_wavs_raises_when_nothing_to_join():
    with pytest.raises(ValueError):
        playback.join_wavs([b"broken"])
    with pytest.raises(ValueError):
        playback.join_wavs([])


# --- 測定の読み上げを止めたとき (古い音声が次の測定の後に鳴らない) -------------


def _wait_scout_job(job_id: str, timeout: float = 5.0) -> dict:
    job = server._scout_speech_jobs[job_id]
    assert job["done"].wait(timeout=timeout)
    return job


def test_scout_stop_cancels_a_prepared_readout(fake_player, monkeypatch):
    monkeypatch.setattr(server, "_speech_audio", lambda req, canceled=None: make_wav(0.05))
    client = TestClient(server.app)
    assert client.post("/speak/scout/prepare", json={
        "id": "job-cancel",
        "items": [{"label": "scout-react-1-1", "text": "フン...雑魚め..."}],
    }).status_code == 200
    _wait_scout_job("job-cancel")

    # 次の測定に移った。まだ鳴らしていないので、鳴っている音には触らない。
    client.post("/speak/stop", json={"id": "job-cancel"})
    assert fake_player.stopped == []

    # 遅れて届いた再生は捨てる。ここで begin すると次の測定の音まで止めてしまう。
    assert client.post("/speak/scout/play", json={"id": "job-cancel"}).json() == {
        "played": False,
    }
    assert fake_player.started == []


def test_scout_play_of_unknown_job_is_not_played(fake_player):
    r = TestClient(server.app).post("/speak/scout/play", json={"id": "job-missing"})
    assert r.json() == {"played": False}
    assert fake_player.started == []
    assert fake_player.stopped == []


def test_scout_stop_while_play_waits_for_synthesis(fake_player, monkeypatch):
    """合成待ちの再生は、止められたら鳴らさない (番号が古くなる)。"""
    started = threading.Event()
    release = threading.Event()

    def slow(req, canceled=None):
        started.set()
        assert release.wait(timeout=5)
        return make_wav(0.05)

    monkeypatch.setattr(server, "_speech_audio", slow)
    client = TestClient(server.app)
    client.post("/speak/scout/prepare", json={
        "id": "job-wait",
        "items": [{"label": "scout-react-1-1", "text": "フン...雑魚め..."}],
    })
    assert started.wait(timeout=5)

    result = {}
    t = threading.Thread(target=lambda: result.update(
        client.post("/speak/scout/play", json={"id": "job-wait"}).json()
    ))
    t.start()
    # play がジョブを取り出して番号を取り終えるまで待ってから止める。
    deadline = time.time() + 5
    while "job-wait" in server._scout_speech_jobs and time.time() < deadline:
        time.sleep(0.01)
    client.post("/speak/stop", json={"id": "job-wait"})
    release.set()
    t.join(timeout=5)

    assert result == {"played": False}
    assert fake_player.started == []


def test_scout_prepare_skips_synthesis_when_canceled(monkeypatch):
    calls = []
    monkeypatch.setattr(
        server, "_speech_audio",
        lambda req, canceled=None: calls.append(req.label) or make_wav(0.05),
    )
    job = {"done": threading.Event(), "wav": None, "canceled": True}
    server._prepare_scout_speech(job, [server.ScoutSpeechItem(label="a", text="x")])
    assert calls == []
    assert job["done"].is_set()


def test_scout_prepare_cancels_an_older_pending_job(fake_player, monkeypatch):
    """次の測定の用意が来たら、前の用意済み・用意中のジョブは捨てる。"""
    monkeypatch.setattr(
        server, "_speech_audio", lambda req, canceled=None: make_wav(0.05),
    )
    client = TestClient(server.app)
    assert client.post("/speak/scout/prepare", json={
        "id": "job-older",
        "items": [{"label": "scout-react-1-1", "text": "フン...雑魚め..."}],
    }).status_code == 200
    _wait_scout_job("job-older")

    assert client.post("/speak/scout/prepare", json={
        "id": "job-latest",
        "items": [{"label": "scout-react-1-1", "text": "フン...雑魚め..."}],
    }).status_code == 200
    _wait_scout_job("job-latest")

    assert client.post("/speak/scout/play", json={"id": "job-older"}).json() == {
        "played": False,
    }
    assert fake_player.started == []
    assert client.post("/speak/scout/play", json={"id": "job-latest"}).json() == {
        "played": True,
    }
    assert len(fake_player.started) == 1


def test_number_speech_skips_synthesis_if_canceled_while_waiting(monkeypatch):
    """合成の順番待ちの間に止められた古い測定は、VOICEVOX を呼ばずに抜ける。"""
    entered = threading.Event()
    release = threading.Event()

    class Gate:
        def __enter__(self):
            entered.set()
            assert release.wait(timeout=5)

        def __exit__(self, *exc):
            return False

    calls = []
    monkeypatch.setattr(server, "_number_speak_slots", Gate())
    monkeypatch.setattr(
        server.tts, "synthesize",
        lambda text: calls.append(text) or make_wav(0.05),
    )
    canceled = threading.Event()
    err = {}

    def run():
        req = server.SpeakRequest(label="scout-number", text="戦闘力……五", store=False)
        try:
            server._speech_audio(req, canceled=canceled.is_set)
        except BaseException as e:  # noqa: BLE001 - 抜け方の種類を試験で見る
            err["exc"] = e

    t = threading.Thread(target=run)
    t.start()
    assert entered.wait(timeout=5)
    canceled.set()
    release.set()
    t.join(timeout=5)

    assert isinstance(err.get("exc"), server._SpeechCanceled)
    assert calls == []
