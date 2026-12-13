"""
設定値を一箇所に集約。環境変数で上書き可能。
例: CAM_INDEX=1 MODEL=yolov8s.pt python3 -m backend.server
"""
from __future__ import annotations

import os
import platform
import sys

from .calib_store import calib_path as _calib_path
from .calib_store import load as _load_saved_view
from .paths import DATA_DIR

# サーバ画面で 's' を押して保存した調整値(ズーム/切り抜き位置)。
# 環境変数で明示されていない項目だけがこの値を初期値として使う。
_SAVED_VIEW: dict[str, float] = _load_saved_view()


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, default))
    except (TypeError, ValueError):
        return default


def _bool(name: str, default: bool) -> bool:
    """環境変数を 0/1 整数として読み、bool に変換する。不正値は既定値。"""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return bool(int(raw))
    except (TypeError, ValueError):
        return default


def _float_view(name: str, saved_key: str, default: float) -> float:
    """
    調整値を「環境変数 > 保存ファイル(calib.json) > 既定値」の優先順位で読む。

    明示指定を最優先にする方針の詳細: docs/adr/0004-config-resolution-order.md
    """
    raw = os.environ.get(name, "").strip()
    if raw:
        try:
            return float(raw)
        except ValueError:
            pass  # 不正な値は指定が無かったものとして扱う
    saved = _SAVED_VIEW.get(saved_key)
    return default if saved is None else saved


# --- カメラ ---
# カメラ選択は次の優先順位:
#   1. CAM_INDEX を明示指定 -> その番号を使う (最優先)
#   2. CAM_NAME に名前 -> その名前を含むカメラを自動で探して使う (既定: InnoMaker)
#   3. どちらも解決できなければ index 0
#
# 既定で CAM_NAME="Innomaker" にしてあるのは外付けカメラを狙い撃ちするため (理由: docs/adr/0005-camera-selection.md)
# CAM_INDEX_ENV が None = 環境変数で明示されていない、を意味する。
CAM_INDEX_ENV: int | None = (
    int(os.environ["CAM_INDEX"]) if os.environ.get("CAM_INDEX", "").strip().isdigit()
    else None
)
# 後方互換: 既存コードが参照する CAM_INDEX。明示が無ければフォールバック値0。
CAM_INDEX: int = CAM_INDEX_ENV if CAM_INDEX_ENV is not None else 0
# 名前一致で選ぶ対象(部分一致・大文字小文字無視)。空文字なら名前選択を使わない。
CAM_NAME: str = os.environ.get("CAM_NAME", "Innomaker")
CAM_WIDTH: int = _int("CAM_WIDTH", 1280)
CAM_HEIGHT: int = _int("CAM_HEIGHT", 720)
CAM_FPS: int = _int("CAM_FPS", 30)
# カメラに要求する映像の符号化方式 (FOURCC 4文字)。空文字なら要求しない。
# Windows の DirectShow は UVC カメラを既定で非圧縮 YUY2 で開き、USB 帯域の都合で
# 1280x720 が 5〜10fps に落ちやすい。MJPG を要求すると 30fps が出るため、
# Windows だけ既定で MJPG にする (理由: docs/adr/0041-windows-camera-support.md)
CAM_FOURCC: str = os.environ.get(
    "CAM_FOURCC", "MJPG" if platform.system() == "Windows" else ""
).strip()
# 起動画面でカメラを探すとき、名前が取れない環境で試す index の数 (0〜N-1)。
CAM_PROBE_MAX: int = _int("CAM_PROBE_MAX", 6)

# --- カメラ自動再接続 ---
# 接触不良などでカメラが途中で外れても、再び刺されば自動で再オープンし、
# 映像と処理を復帰させる。切断中は「再接続中」のプレースホルダーを配信する。
# 動作の詳細: docs/adr/0035-camera-auto-reconnect.md
CAM_RECONNECT: bool = _bool("CAM_RECONNECT", True)
# 連続でこの回数だけ grab() に失敗したら切断とみなして再オープンへ切り替える。
# 失敗は 10ms 間隔で数えるので、既定 30 回は下限 0.3 秒。失敗1回あたりの所要次第で
# おおむね 0.3〜1 秒程度で検知する。
CAM_FAIL_LIMIT: int = _int("CAM_FAIL_LIMIT", 30)
# 再オープンに失敗したときの再試行間隔(秒)。カメラが戻るまで試し続ける。
CAM_RETRY_WAIT: float = _float("CAM_RETRY_WAIT", 1.0)

# 取得フレームの向き補正。カメラが逆さに取り付けられているため既定で180°回転。
#   "180"  : 上下+左右を反転(= 180°回転)。逆さ付けカメラの正しい補正。
#   "v"    : 上下のみ反転
#   "h"    : 左右のみ反転(鏡像)
#   "none" : 補正しない
# 反転はカメラ読取の時点で行う (理由: docs/adr/0007-viewport-crop-calibration.md)
CAM_FLIP: str = os.environ.get("CAM_FLIP", "180").strip().lower()

# デジタルズーム倍率。1.0で等倍(クロップなし)。1.5なら幅・高さを1/1.5に中央クロップする。
# 1.0未満は余白を足す意味になり無効なので1.0にクランプする。
CAM_ZOOM: float = max(1.0, _float_view("CAM_ZOOM", "zoom", 1.0))

# 切り抜き中心のオフセット。フレーム全体の幅/高さに対する正規化値
# (全体比にする理由: docs/adr/0007-viewport-crop-calibration.md)
# 0.1 = フレーム幅の10%ぶん右へ、-0.1 = 10%ぶん左へ。yは+で下へ。
CAM_OFFSET_X: float = _float_view("CAM_OFFSET_X", "offset_x", 0.0)
CAM_OFFSET_Y: float = _float_view("CAM_OFFSET_Y", "offset_y", 0.0)

# 調整値の保存先(サーバ画面の 's' キーで書き込む)。CALIB_FILE で変更可。
CALIB_FILE: str = str(_calib_path())
if _SAVED_VIEW:
    # 表示するのは環境変数の上書きまで含めた確定値(実際にカメラへ渡る初期値)。
    print(
        f"[calib] {CALIB_FILE} を読み込みました。初期値: "
        f"CAM_ZOOM={CAM_ZOOM} CAM_OFFSET_X={CAM_OFFSET_X} CAM_OFFSET_Y={CAM_OFFSET_Y}"
    )

# --- 検出モデル ---
# 認識できる物体の種類はモデルで決まる:
#   - yoloe-11l-seg-pf.pt (既定)   : オープン語彙「プロンプトフリー」。LVIS等1200+の
#                                    語彙で、クラス指定なしに見えたモノへ名前を付ける。
#                                    鑑定の対象を限定しない用途に合う。s/m は同じ語彙の
#                                    小型版で、速度優先ならそちら。
#   - yoloe-11s-seg.pt + CLASSES   : テキスト指定モード。CLASSESで挙げた任意の物体だけ
#                                    を検出(例: CLASSES="wallet,watch,ring")。
#   - yolov8n.pt 等                : COCO 80カテゴリ。最軽量・最速だが語彙が狭い。
# 既定を YOLOE-pf にした理由: docs/adr/0040-default-model-yoloe.md
# モデル(.pt)は初回に自動ダウンロードされる。
MODEL: str = os.environ.get("MODEL", "yoloe-11l-seg-pf.pt")

# オープン語彙(YOLOE/YOLO-World)用: 検出したいクラス名をカンマ区切りで指定。
# 指定すると set_classes() でそのクラスだけに絞る。空なら未使用
# (= 通常モデルのCOCO80、またはプロンプトフリーモデルの内蔵語彙のまま)。
_classes_raw: str = os.environ.get("CLASSES", "").strip()
CLASSES: list[str] = (
    [c.strip() for c in _classes_raw.split(",") if c.strip()] if _classes_raw else []
)

CONF_THRES: float = _float("CONF_THRES", 0.35)   # 信頼度しきい値
IOU_THRES: float = _float("IOU_THRES", 0.45)
# 推論サイズ(小さいほど速い)。640が標準。
IMG_SIZE: int = _int("IMG_SIZE", 640)
# 一度に表示・配信する検出数の上限(信頼度の高い順にN件)。
# 多クラスモデルで表示が増えすぎる/重い時に小さくする。0以下で無制限。
MAX_DET: int = _int("MAX_DET", 15)

# マスク生成と Results 構築を省いた推論経路を使う。0 で ultralytics の predict() に戻す。
# 出力は predict() と一致する (理由: docs/adr/0016-mask-free-fast-inference.md)
FAST_INFER: bool = _bool("FAST_INFER", True)
# 同一物体に別ラベルの枠が重なった場合、信頼度の高い方だけを残す IoU 閾値。
# 0 以下で無効。高速経路でのみ効く (理由: docs/adr/0016-mask-free-fast-inference.md)
DEDUP_IOU: float = _float("DEDUP_IOU", 0.85)
# 検出語彙の絞り込み。`auto`(既定) / `lvis` / `all`(絞らない) / 1行1語のファイルパス。
# プロンプトフリーの内蔵語彙 4585 語には物体でない語 (`stack` `darkness` `computer room`)
# が多く、実在の物体名と競合してラベルのちらつきを起こす。`auto` は語彙の大きい
# モデルのときだけ LVIS で絞る (理由: docs/adr/0018-vocabulary-restriction.md)
VOCAB: str = os.environ.get("VOCAB", "auto").strip()

# --- 検出安定化 ---
# 時系列フィルタで検出結果のフリッカーを抑制する。STAB_ENABLED=0 で無効。
STAB_ENABLED: bool = _bool("STAB_ENABLED", True)
STAB_APPEAR_CONF: float = _float("STAB_APPEAR_CONF", 0.45)   # 出現確定の生 conf
STAB_LOSE_CONF: float = _float("STAB_LOSE_CONF", 0.25)       # 消失判定の生 conf
STAB_LOSE_HOLD_SEC: float = _float("STAB_LOSE_HOLD_SEC", 0.3)  # 消失ヒステリシス秒数
STAB_LABEL_HOLD_SEC: float = _float("STAB_LABEL_HOLD_SEC", 0.3)  # ラベル確定遅延秒数
STAB_ALPHA: float = _float("STAB_ALPHA", 0.4)                # EMA 係数(大きいほど追従が速い)
STAB_IOU: float = _float("STAB_IOU", 0.3)                    # 同一ラベルのマッチ閾値


def _auto_device() -> str:
    """
    推論デバイスを決める。
    優先順位: 環境変数 DEVICE > Apple Silicon の MPS > CUDA(NVIDIA GPU) > CPU。

    詳細 (import 保護など): docs/adr/0009-inference-device-selection.md
    """
    env = os.environ.get("DEVICE", "").strip()
    if env:
        return env

    is_apple_silicon = platform.system() == "Darwin" and platform.machine() == "arm64"
    try:
        import torch  # ultralytics の依存。未導入なら下の heuristic にフォールバック。

        if is_apple_silicon and torch.backends.mps.is_available():
            return "mps"
        if torch.cuda.is_available():
            return "cuda"
        return "cpu"
    except Exception:
        # torch 未導入時: Apple Silicon なら mps を希望値として返す
        # (実際の可否は推論時に torch が判定する)
        return "mps" if is_apple_silicon else ""


# 'cpu' / 'cuda' / 'mps'(Apple Silicon GPU)。
# 空文字なら ultralytics の自動選択。Apple Silicon では自動で 'mps' になる。
DEVICE: str = _auto_device()

# --- 起動 ---
# 起動画面 (ブラウザ) で、使うカメラと検出モデルを選んでから検出を始める。
# 0 で従来どおり即座に検出を始める (`--no-select` と同じ)。
# 動作の詳細: docs/adr/0043-startup-selection-screen.md
SETUP: bool = _bool("SETUP", True)
# 起動したらブラウザで画面を開く。exe (ダブルクリック起動) では既定で開き、
# 開発時の `python -m backend.server` では従来どおり開かない。
OPEN_BROWSER: bool = _bool("OPEN_BROWSER", bool(getattr(sys, "frozen", False)))

# --- 配信 ---
HOST: str = os.environ.get("HOST", "127.0.0.1")
PORT: int = _int("PORT", 8100)
# WebSocketで検出JSONを送る頻度の上限(fps)。
STREAM_FPS: int = _int("STREAM_FPS", 15)
# MJPEGデバッグ映像のJPEG品質(1-100)。
JPEG_QUALITY: int = _int("JPEG_QUALITY", 70)

# --- AI説明 ---
# 単体鑑定で固定した物体の説明文をローカルLLM(Ollama)で生成する。
# モデル選定の経緯: docs/adr/0024-llm-object-explanation.md
OLLAMA_URL: str = os.environ.get("OLLAMA_URL", "http://localhost:11434")


def _default_ollama_model() -> str:
    """
    AI説明に使うモデルの既定値。

    Apple Silicon では MLX エンジン版(gemma4:e4b-mlx)を使う。同じ4bit量子化でも
    prefill が実測で約3倍速く(240→720 tok/s)、ウォーム時の鑑定文が約2秒で返る。
    ただし `ollama pull gemma4:e4b-mlx` が必要 (実測と経緯:
    docs/adr/0036-llm-generation-latency.md)。それ以外の環境では llama.cpp 版の
    gemma4:e4b を使う。
    """
    if platform.system() == "Darwin" and platform.machine() == "arm64":
        return "gemma4:e4b-mlx"
    return "gemma4:e4b"


OLLAMA_MODEL: str = os.environ.get("OLLAMA_MODEL", _default_ollama_model())
# 生成後にモデルをGPUメモリへ残す時間。未ロードからの1回目は実測5〜19秒かかり、
# 既定の5分だと鑑定の間隔が空くたびにこれを払う。30分はYOLO/VOICEVOXと
# メモリを競合させないための折衷。即解放したい場合は "0" を指定する。
# 実測と選定理由: docs/adr/0036-llm-generation-latency.md
OLLAMA_KEEP_ALIVE: str = os.environ.get("OLLAMA_KEEP_ALIVE", "30m")
# 生成完了を待つ上限秒。ウォーム時は約2〜10秒、未ロード時は実測で最大27秒
# かかるため、未ロードでも切れない余裕を見て60秒にする
# (実測: docs/adr/0036-llm-generation-latency.md)。
EXPLAIN_TIMEOUT_SEC: float = _float("EXPLAIN_TIMEOUT_SEC", 60.0)

# 画像入力に対応した Ollama のモデル名。未対応だと /physique が 503 になり、
# フロントは段階1へフォールバックする。既定は鑑定文と同じモデル。
VISION_MODEL: str = os.environ.get("VISION_MODEL", OLLAMA_MODEL).strip() or OLLAMA_MODEL
# 画像判定の待ち時間の上限。フロントはカウントアップ中（約3.6秒）だけ待ち、
# それ以降は段階1の結果で確定する。
PHYSIQUE_TIMEOUT_SEC: float = _float("PHYSIQUE_TIMEOUT_SEC", 12.0)

# 全ラベル分の鑑定文を事前生成して溜めておく永続キャッシュの保存先(JSON)。
# COCO/LVISの語彙は有限なので、あらかじめ全件生成しておけばウォーム時でも
# 約2秒かかる生成(docs/adr/0036-llm-generation-latency.md)を待たずに済む。
# calib.json と同じ「プロジェクトルート直下」の流儀 (理由: docs/adr/0038-explain-persistent-cache.md)。
# 空文字にすると永続化を無効化し、プロセス内キャッシュのみで動く。
EXPLAIN_CACHE_PATH: str = os.environ.get(
    "EXPLAIN_CACHE_PATH",
    str(DATA_DIR / "explain_cache.json"),
).strip()

# --- 読み上げ (TTS) ---
# 鑑定文を音声で読み上げる。選択肢は
# "voicevox"(VOICEVOX ENGINE、キャラクター性のある声) /
# "say"(macOS同梱コマンド。macOS専用) / "off"(無効)。
# VOICEVOX は macOS 以外でも動くため、既定を platform 判定なしに "voicevox" にする
# (経緯: docs/adr/0026-voicevox-character-voice.md)。
_default_tts = "voicevox"
TTS_BACKEND: str = os.environ.get("TTS_BACKEND", _default_tts).strip().lower()

# VOICEVOX ENGINE の接続先。事前に ENGINE(またはアプリ)を起動しておく必要がある。
VOICEVOX_URL: str = os.environ.get("VOICEVOX_URL", "http://localhost:50021")
# 話者ID。既定の 82 は「青山龍星」のスタイル「不機嫌」。ぶっきらぼうで低い声が
# 無口な職人鑑定士という人物像に合う (経緯: docs/adr/0026-voicevox-character-voice.md)。
# 他の声は ENGINE 起動中に `GET /speakers` で一覧できる。
VOICEVOX_SPEAKER: int = _int("VOICEVOX_SPEAKER", 82)
VOICEVOX_SPEED: float = _float("VOICEVOX_SPEED", 1.0)        # speedScale。1.0が標準、小さいほど遅い
VOICEVOX_PITCH: float = _float("VOICEVOX_PITCH", -0.05)      # pitchScale。0.0が標準、負で低い声になる
VOICEVOX_INTONATION: float = _float("VOICEVOX_INTONATION", 1.0)  # intonationScale。1.0が標準

# 以下2つは TTS_BACKEND="say"(macOS専用)のときだけ使う設定。
# 声の種類。ターミナルで `say -v '?'` を実行すると導入済みの声を一覧できる。
# Grandpa(老翁の声)を既定にしているのは、無口な職人鑑定士という人物像に寄せた
# 選択のため (経緯: docs/adr/0025-inspector-voice-readout.md)。
TTS_VOICE: str = os.environ.get("TTS_VOICE", "Grandpa")
# 話速(words/min相当)。say の既定は175だが、重々しく読ませるため落としてある。
TTS_RATE: int = _int("TTS_RATE", 130)
# 合成完了を待つ上限秒(say / voicevox 共通)。実測は鑑定文1件あたり
# voicevox が 1.3〜2.9秒(文の長さによる)、say が約0.5秒(初回のみ声の読み込みで約2秒)。
TTS_TIMEOUT_SEC: float = _float("TTS_TIMEOUT_SEC", 20.0)

# 合成済みWAVをディスクへ永続化する保存先ディレクトリ。プロセス内の
# `_speak_cache`(32件LRU、server.py)はサーバ再起動で消え、合成には1件
# 5〜10秒かかるため、ディスクにも残して次回起動や事前合成
# (`backend/precompute_speak.py`)から使い回せるようにする。空文字なら
# 永続化を無効にする(既定はリポジトリ直下の calib.json に倣いルート相対)。
# 容量の目安: WAV(24kHz/16bit/mono)は1件あたり0.5〜1MB程度。COCO 80クラス
# 全件で40〜70MB程度になる見込み(推定: docs/adr/0039-speak-persistent-cache.md)。
_DEFAULT_SPEAK_CACHE_DIR = DATA_DIR / "speak_cache"
SPEAK_CACHE_DIR: str = os.environ.get("SPEAK_CACHE_DIR", str(_DEFAULT_SPEAK_CACHE_DIR))

# --- 終了 ---
# Ctrl+C を押してから強制的に閉じるまでの秒数。uvicorn は既定で処理中のリクエストを
# 最後まで待つが、鑑定文の生成(最大30秒)や音声合成(最大20秒)の最中だとその間ずっと
# 終われない。止めると決めた後の生成結果に用は無いので打ち切る
# (理由: docs/adr/0032-prompt-shutdown.md)。
SHUTDOWN_GRACE_SEC: float = _float("SHUTDOWN_GRACE_SEC", 2.0)

# --- 音声コマンド ---
# マイクで決まった言葉を聞き取り、キーと同じ操作をする (理由: docs/adr/0045-voice-commands.md)。
# 0 にするとマイクに一切触れない。マイクやモデルが無いときは、キー操作だけで普通に動く。
VOICE: bool = _bool("VOICE", True)
# 使うマイクの名前の一部 (大文字小文字は無視)。空なら OS の既定のマイク。
MIC_NAME: str = os.environ.get("MIC_NAME", "").strip()
# Vosk の日本語モデルの置き場所。無ければ VOSK_MODEL_URL から初回だけ取ってきてここへ置く
# (exe では exe の隣。検出モデル .pt と同じく利用者側に溜まるもの)。
VOSK_MODEL: str = os.environ.get(
    "VOSK_MODEL", str(DATA_DIR / "vosk-model-small-ja-0.22")
)
# モデルの取得元。空にすると取りに行かない (ネットにつながない環境で、手で置く場合)。
VOSK_MODEL_URL: str = os.environ.get(
    "VOSK_MODEL_URL", "https://alphacephei.com/vosk/models/vosk-model-small-ja-0.22.zip"
).strip()
