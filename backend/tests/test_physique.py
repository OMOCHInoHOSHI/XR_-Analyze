"""
戦闘力測定モードの段階2: 画像対応 LLM による体格判定 (backend/physique.py, POST /physique) の unit test
(docs/adr/0041-power-level-scouter-mode.md)。

Ollama には一切接続しない。urllib.request.urlopen を monkeypatch した擬似レスポンスで
classify() を検証し、エンドポイントは server.pipeline と physique.classify を差し替えて直接呼ぶ。

実行: .venv/Scripts/python -m pytest
"""
from __future__ import annotations

import base64
import json
import urllib.error

import cv2
import numpy as np
import pytest

from backend import config as config_mod
from backend import physique as physique_mod
from backend import server as server_mod


class _FakeResponse:
    """urlopen() の戻り値を模す (__enter__ / __exit__ / read())。"""

    def __init__(self, body_bytes: bytes):
        self._body = body_bytes

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def read(self) -> bytes:
        return self._body


def _chat_json(content: str) -> bytes:
    return json.dumps({"message": {"role": "assistant", "content": content}, "done": True}).encode("utf-8")


def _dummy_frame(w: int = 1000, h: int = 800) -> np.ndarray:
    return np.zeros((h, w, 3), dtype=np.uint8)


# --- 6語の応答マッピングと句読点・説明文の許容 ---

@pytest.mark.parametrize(
    ("reply", "expected"),
    [
        ("巨漢", "large"),
        ("筋肉質", "muscular"),
        ("標準", "normal"),
        ("小柄", "slim"),
        ("子ども", "child"),
        ("赤子", "baby"),
    ],
)
def test_classify_maps_all_six_words(monkeypatch, reply, expected):
    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: _FakeResponse(_chat_json(reply)),
    )
    frame = _dummy_frame()
    assert physique_mod.classify(frame, (0.2, 0.2, 0.4, 0.5)) == expected


@pytest.mark.parametrize(
    ("reply", "expected"),
    [
        ("  標準。 \n", "normal"),
        ("「筋肉質」！", "muscular"),
        ("体格は標準です。", "normal"),
        ("巨漢または筋肉質に見えます", "large"),
        ("子ども（小柄）", "child"),
        ("赤子？", "baby"),
    ],
)
def test_classify_tolerates_punctuation_and_extra_text(monkeypatch, reply, expected):
    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: _FakeResponse(_chat_json(reply)),
    )
    frame = _dummy_frame()
    assert physique_mod.classify(frame, (0.2, 0.2, 0.4, 0.5)) == expected


def test_classify_raises_on_unknown_response(monkeypatch, capsys):
    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: _FakeResponse(_chat_json("不明な体格")),
    )
    frame = _dummy_frame()
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(frame, (0.2, 0.2, 0.4, 0.5))
    assert "[physique]" in capsys.readouterr().out


def test_classify_raises_when_model_says_unknown(monkeypatch):
    # 判断不能は「標準」にせず、フロントを段階1へフォールバックさせる。
    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: _FakeResponse(_chat_json("不明")),
    )
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(_dummy_frame(), (0.2, 0.2, 0.4, 0.5))


# --- 通信エラー・タイムアウト・不正JSON ---

@pytest.mark.parametrize(
    "exc",
    [
        urllib.error.HTTPError(
            url="http://localhost:11434/api/chat",
            code=500,
            msg="Internal Server Error",
            hdrs=None,
            fp=None,
        ),
        urllib.error.URLError("connection refused"),
        TimeoutError("timed out"),
    ],
)
def test_classify_raises_physique_unavailable_on_network_errors(monkeypatch, exc):
    def fake_urlopen(req, timeout=None):
        raise exc

    monkeypatch.setattr(physique_mod.urllib.request, "urlopen", fake_urlopen)
    frame = _dummy_frame()
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(frame, (0.2, 0.2, 0.4, 0.5))


def test_classify_raises_on_invalid_json_or_missing_keys(monkeypatch):
    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: _FakeResponse(b"{broken json"),
    )
    frame = _dummy_frame()
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(frame, (0.2, 0.2, 0.4, 0.5))

    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: _FakeResponse(b'{"unexpected": 1}'),
    )
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(frame, (0.2, 0.2, 0.4, 0.5))


# --- リクエスト body と切り抜き画像の検証 ---

def test_classify_sends_expected_payload_and_cropped_image(monkeypatch):
    captured = {}

    def fake_urlopen(req, timeout=None):
        captured["url"] = req.full_url
        captured["timeout"] = timeout
        captured["body"] = json.loads(req.data.decode("utf-8"))
        return _FakeResponse(_chat_json("巨漢"))

    monkeypatch.setattr(physique_mod.urllib.request, "urlopen", fake_urlopen)

    # 1000x800 のフレームで box=(0.2, 0.2, 0.5, 0.5)
    # 余白各辺 12% -> 幅 0.5 * 1.24 = 0.62 (620px), 高さ 0.5 * 1.24 = 0.62 (496px)
    frame = _dummy_frame(w=1000, h=800)
    result = physique_mod.classify(frame, (0.2, 0.2, 0.5, 0.5))

    assert result == "large"
    assert captured["timeout"] == config_mod.PHYSIQUE_TIMEOUT_SEC
    body = captured["body"]
    assert body["model"] == config_mod.VISION_MODEL
    assert body["stream"] is False
    assert body["think"] is False
    assert body["options"]["temperature"] == 0
    images = body["messages"][0]["images"]
    assert isinstance(images, list) and len(images) == 1 and isinstance(images[0], str)

    raw_jpeg = base64.b64decode(images[0])
    decoded = cv2.imdecode(np.frombuffer(raw_jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert decoded is not None
    crop_h, crop_w = decoded.shape[:2]
    assert crop_w == 620
    assert crop_h == 496


def test_classify_clamps_crop_at_frame_edges(monkeypatch):
    captured = {}

    def fake_urlopen(req, timeout=None):
        captured["body"] = json.loads(req.data.decode("utf-8"))
        return _FakeResponse(_chat_json("標準"))

    monkeypatch.setattr(physique_mod.urllib.request, "urlopen", fake_urlopen)

    frame = _dummy_frame(w=640, h=480)
    # 画面端からはみ出す枠でもクランプされてフレーム内に収まる
    result = physique_mod.classify(frame, (-0.1, -0.1, 1.2, 1.2))
    assert result == "normal"

    raw_jpeg = base64.b64decode(captured["body"]["messages"][0]["images"][0])
    decoded = cv2.imdecode(np.frombuffer(raw_jpeg, dtype=np.uint8), cv2.IMREAD_COLOR)
    assert decoded is not None
    crop_h, crop_w = decoded.shape[:2]
    assert crop_w == 640
    assert crop_h == 480


def test_classify_rejects_too_small_or_outside_box(monkeypatch):
    monkeypatch.setattr(
        physique_mod.urllib.request,
        "urlopen",
        lambda req, timeout=None: (_ for _ in ()).throw(AssertionError("urlopen should not be called")),
    )
    frame = _dummy_frame(w=1000, h=1000)
    # 10x10px (余白込みでも約12px < 32px)
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(frame, (0.5, 0.5, 0.01, 0.01))

    # 完全に画面外の枠
    with pytest.raises(physique_mod.PhysiqueUnavailable):
        physique_mod.classify(frame, (1.2, 1.2, 0.2, 0.2))


# --- POST /physique エンドポイントのテスト ---

class _FakePipeline:
    def __init__(self, frame):
        self._frame = frame

    def snapshot(self):
        return 1, self._frame, []


def test_physique_endpoint_returns_classified_key(monkeypatch):
    frame = _dummy_frame(w=640, h=480)
    monkeypatch.setattr(server_mod, "pipeline", _FakePipeline(frame))
    monkeypatch.setattr(server_mod.physique_mod, "classify", lambda f, b: "large")

    req = server_mod.PhysiqueRequest(
        box=server_mod.PhysiqueBox(x=0.1, y=0.2, w=0.3, h=0.4)
    )
    assert server_mod.physique(req) == {"physique": "large"}


def test_physique_endpoint_503_when_frame_or_pipeline_missing(monkeypatch):
    monkeypatch.setattr(server_mod, "pipeline", None)
    req = server_mod.PhysiqueRequest(
        box=server_mod.PhysiqueBox(x=0.1, y=0.2, w=0.3, h=0.4)
    )
    with pytest.raises(server_mod.HTTPException) as exc1:
        server_mod.physique(req)
    assert exc1.value.status_code == 503

    monkeypatch.setattr(server_mod, "pipeline", _FakePipeline(None))
    with pytest.raises(server_mod.HTTPException) as exc2:
        server_mod.physique(req)
    assert exc2.value.status_code == 503


def test_physique_endpoint_503_when_classify_raises(monkeypatch):
    frame = _dummy_frame()
    monkeypatch.setattr(server_mod, "pipeline", _FakePipeline(frame))

    def fail_classify(f, b):
        raise physique_mod.PhysiqueUnavailable("Ollama に接続できません")

    monkeypatch.setattr(server_mod.physique_mod, "classify", fail_classify)
    req = server_mod.PhysiqueRequest(
        box=server_mod.PhysiqueBox(x=0.1, y=0.2, w=0.3, h=0.4)
    )
    with pytest.raises(server_mod.HTTPException) as exc:
        server_mod.physique(req)
    assert exc.value.status_code == 503
    assert "Ollama" in exc.value.detail


@pytest.mark.parametrize(("w", "h"), [(0.0, 0.5), (0.5, 0.0), (-0.1, 0.5), (0.5, -0.2)])
def test_physique_endpoint_400_on_non_positive_size(monkeypatch, w, h):
    monkeypatch.setattr(server_mod, "pipeline", _FakePipeline(_dummy_frame()))
    req = server_mod.PhysiqueRequest(
        box=server_mod.PhysiqueBox(x=0.1, y=0.2, w=w, h=h)
    )
    with pytest.raises(server_mod.HTTPException) as exc:
        server_mod.physique(req)
    assert exc.value.status_code == 400


def test_physique_endpoint_clamps_box_to_unit_interval(monkeypatch):
    frame = _dummy_frame()
    monkeypatch.setattr(server_mod, "pipeline", _FakePipeline(frame))
    received = {}

    def record_classify(f, box):
        received["box"] = box
        return "muscular"

    monkeypatch.setattr(server_mod.physique_mod, "classify", record_classify)
    req = server_mod.PhysiqueRequest(
        box=server_mod.PhysiqueBox(x=-0.25, y=1.3, w=1.5, h=0.8)
    )
    res = server_mod.physique(req)
    assert res == {"physique": "muscular"}
    assert received["box"] == (0.0, 1.0, 1.0, 0.8)
