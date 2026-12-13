"""
戦闘力測定モードの段階2: 画像対応 LLM (Ollama /api/chat) による人物の体格判定。

狙った人物の検出枠を最新フレームから余白付きで切り抜き、JPEG Base64 化して
Ollama の画像対応モデルへ問い合わせ、6分類 (巨漢 / 筋肉質 / 標準 / 小柄 / 子ども / 赤子)
から1つ選ばせる。失敗・時間切れは PhysiqueUnavailable を投げ、呼び出し側が 503 を
返してフロントを段階1 (ラベルのみによる分類) へフォールバックさせる。

仕様の根拠: docs/adr/0052-power-level-scouter-mode.md
"""
from __future__ import annotations

import base64
import json
import urllib.error
import urllib.request

import cv2
import numpy as np

from . import config


class PhysiqueUnavailable(RuntimeError):
    """切り抜き不能・Ollama 接続不可・タイムアウト・解釈不能な応答など、体格判定が実行できないことを表す。"""


# 日本語6分類とフロント (PowerLevel.PHYSIQUE_PROB) のキーの対応。
_LABEL_TO_KEY: tuple[tuple[str, str], ...] = (
    ("巨漢", "large"),
    ("筋肉質", "muscular"),
    ("標準", "normal"),
    ("小柄", "slim"),
    ("子ども", "child"),
    ("赤子", "baby"),
)
# 判断不能の宣言。通常の結果として返さず、フロントを段階1へフォールバックさせる。
_UNKNOWN_WORD = "不明"

_PROMPT = (
    "画像に写っている人物の体格を、次の6語から1つだけ選んでください: "
    "巨漢, 筋肉質, 標準, 小柄, 子ども, 赤子。"
    "出力は選んだ語1つだけ。説明・記号・改行は書かない。"
    "人物が写っていない・判断できない場合は「不明」と出力する。"
)

# 切り抜き時の各辺の余白比率 (枠の幅・高さに対する比。各辺12%で合計約124%)。
_PAD_RATIO = 0.12
# 極端に小さい切り抜きを弾く最小ピクセル寸法 (幅・高さともこれ未満なら判定しない)。
_MIN_CROP_PX = 32
_JPEG_QUALITY = 85
_STRIP_CHARS = " \t\r\n　。．.!！?？、,「」『』()（）[]【】\"'"


def _crop_frame(frame: np.ndarray, box: tuple[float, float, float, float]) -> np.ndarray:
    """
    正規化枠 (x, y, w, h) の周囲に余白を足し、0〜1 にクランプして切り抜く。

    切り抜き後の幅または高さが _MIN_CROP_PX 未満なら PhysiqueUnavailable を投げる。
    """
    if frame is None or not isinstance(frame, np.ndarray) or frame.ndim < 2:
        raise PhysiqueUnavailable("映像フレームがありません")
    fh, fw = frame.shape[:2]
    if fw <= 0 or fh <= 0:
        raise PhysiqueUnavailable("映像フレームの寸法が不正です")

    x, y, w, h = box
    if w <= 0.0 or h <= 0.0:
        raise PhysiqueUnavailable("切り抜き枠の大きさが不正です")

    # 枠自体を 0〜1 の画面内へ収めてから余白を足し、再度 0〜1 にクランプする。
    cx0 = max(0.0, min(1.0, float(x)))
    cy0 = max(0.0, min(1.0, float(y)))
    cx1 = max(0.0, min(1.0, float(x) + float(w)))
    cy1 = max(0.0, min(1.0, float(y) + float(h)))
    cw = cx1 - cx0
    ch = cy1 - cy0
    if cw <= 0.0 or ch <= 0.0:
        raise PhysiqueUnavailable("切り抜き枠が画面外です")

    pad_x = cw * _PAD_RATIO
    pad_y = ch * _PAD_RATIO
    nx0 = max(0.0, min(1.0, cx0 - pad_x))
    ny0 = max(0.0, min(1.0, cy0 - pad_y))
    nx1 = max(0.0, min(1.0, cx1 + pad_x))
    ny1 = max(0.0, min(1.0, cy1 + pad_y))

    px0 = max(0, min(fw, int(round(nx0 * fw))))
    py0 = max(0, min(fh, int(round(ny0 * fh))))
    px1 = max(0, min(fw, int(round(nx1 * fw))))
    py1 = max(0, min(fh, int(round(ny1 * fh))))

    if (px1 - px0) < _MIN_CROP_PX or (py1 - py0) < _MIN_CROP_PX:
        raise PhysiqueUnavailable(
            f"切り抜き枠が小さすぎます ({px1 - px0}x{py1 - py0}px)"
        )
    return frame[py0:py1, px0:px1]


def _parse_physique(content: str) -> str:
    """
    LLM の応答文字列から6語のどれかを探し、対応する英語キーを返す。

    複数含まれる場合は応答内で最初に現れた語を採る。どれも無ければ PhysiqueUnavailable。
    """
    cleaned = content.strip(_STRIP_CHARS)
    best_pos: int | None = None
    best_key: str | None = None
    for word, key in _LABEL_TO_KEY:
        pos = cleaned.find(word)
        if pos >= 0 and (best_pos is None or pos < best_pos):
            best_pos = pos
            best_key = key
    unknown_pos = cleaned.find(_UNKNOWN_WORD)
    if best_key is not None and not (unknown_pos >= 0 and unknown_pos < best_pos):
        return best_key

    preview = content.strip().replace("\n", " ")[:40]
    print(f"[physique] 未知の応答を破棄しました: {preview!r}")
    raise PhysiqueUnavailable("体格の判定結果を解釈できませんでした")


def classify(frame: np.ndarray, box: tuple[float, float, float, float]) -> str:
    """
    フレームと正規化座標 (x, y, w, h) から人物を切り抜き、Ollama で体格を6分類する。

    戻り値は "large" / "muscular" / "normal" / "slim" / "child" / "baby" のいずれか。
    失敗時はすべて PhysiqueUnavailable を投げる。
    """
    crop = _crop_frame(frame, box)
    ok, buf = cv2.imencode(
        ".jpg", crop, [int(cv2.IMWRITE_JPEG_QUALITY), _JPEG_QUALITY]
    )
    if not ok:
        raise PhysiqueUnavailable("切り抜き画像の JPEG 変換に失敗しました")
    b64 = base64.b64encode(buf.tobytes()).decode("ascii")

    body = json.dumps({
        "model": config.VISION_MODEL,
        "messages": [{"role": "user", "content": _PROMPT, "images": [b64]}],
        "stream": False,
        "think": False,
        "keep_alive": config.OLLAMA_KEEP_ALIVE,
        "options": {"temperature": 0, "num_predict": 24},
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{config.OLLAMA_URL.rstrip('/')}/api/chat",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=config.PHYSIQUE_TIMEOUT_SEC) as resp:
            raw = resp.read().decode("utf-8")
        data = json.loads(raw)
        if not isinstance(data, dict):
            raise KeyError("response is not a JSON object")
        msg = data["message"]
        if not isinstance(msg, dict):
            raise KeyError("message is not a JSON object")
        content = msg["content"]
        if not isinstance(content, str):
            raise KeyError("content is not a string")
    except (
        urllib.error.URLError,
        TimeoutError,
        json.JSONDecodeError,
        KeyError,
        UnicodeDecodeError,
    ) as e:
        raise PhysiqueUnavailable(
            "体格判定 (Ollama) に失敗しました。モデルと起動状態を確認してください"
        ) from e

    return _parse_physique(content)
