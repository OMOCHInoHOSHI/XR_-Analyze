#!/usr/bin/env python3
"""スカウター反応セリフを VOICEVOX 青山龍星(不機嫌, id=82) で生成し speak_cache/<ラベル>.wav に保存する。
使い方: VOICEVOX アプリを起動した状態で  python3 tools/gen_scout_voices.py
"""
import array, io, json, math, os, sys, urllib.parse, urllib.request, wave

URL = os.environ.get("VOICEVOX_URL", "http://localhost:50021")
SPEAKER = 82  # 青山龍星 / 不機嫌
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "speak_cache")

# 強さのプリセット (speed, pitch, intonation, volume)  ※音量は揃え、強さは速さ・高さ・抑揚で出す
CALM   = (0.90, -0.08, 0.80, 1.0)  # 見下し・吐き捨て
MID    = (1.00, -0.05, 1.10, 1.0)  # 少し感心しつつ不機嫌
SHOCK  = (1.12,  0.00, 1.45, 1.0)  # 動揺・叫び
MAX    = (1.18,  0.03, 1.60, 1.0)  # 最大の取り乱し
STUN   = (0.85, -0.06, 0.95, 1.0)  # 呆然

LINES = [
    ("scout-react-1-0", "戦闘力… たったの5か… ゴミめ…", CALM),
    ("scout-react-1-1", "フン...雑魚め...", CALM),
    ("scout-react-1-2", "……取るに足らんな", CALM),
    ("scout-react-2-0", "そこそこやるようだな", MID),
    ("scout-react-2-1", "ほう？なかなかやるな", MID),
    ("scout-react-2-2", "地球人にしては一丁前だな", MID),
    ("scout-react-3-0", "バカなっ！！！ 戦闘力があがっていく！！！", SHOCK),
    ("scout-react-3-1", "こいつにこの数値はありえない！故障に違いない！！", SHOCK),
    ("scout-react-3-2", "な、なんだこの数値は……!?", SHOCK),
    ("scout-react-3-3", "……戦闘力五千以上だ...！", SHOCK),
    ("scout-react-4-0", "は、八千以上……！？ そりゃあマチガイだぜ、故障だ！！", MAX),
    ("scout-react-4-1", "なに！？ 九千…一万……", MAX),
    ("scout-react-4-2", "き、貴様……どうやってこんな力を手にいれた！", MAX),
    ("scout-react-4-3", "き…きさま…どうしてそんなに戦闘力が変化できるんだ…！？", MAX),
    ("scout-react-5-0", "……計測不能だと?", STUN),
]

TARGET_RMS_DB = -18.0  # 全ファイルをこの平均音量(dBFS)に揃える
PEAK_LIMIT = 0.95      # 音割れ防止のピーク上限

def normalize(wav_bytes):
    with wave.open(io.BytesIO(wav_bytes)) as w:
        params = w.getparams()
        assert params.sampwidth == 2
        x = array.array("h", w.readframes(params.nframes))
    if sys.byteorder == "big":
        x.byteswap()
    n = len(x) or 1
    rms = math.sqrt(sum(v * v for v in x) / n) / 32768 or 1e-9
    peak = (max(abs(v) for v in x) / 32768) if x else 1e-9
    gain = 10 ** (TARGET_RMS_DB / 20) / rms
    gain = min(gain, PEAK_LIMIT / max(peak, 1e-9))
    y = array.array("h", (max(-32768, min(32767, int(round(v * gain)))) for v in x))
    if sys.byteorder == "big":
        y.byteswap()
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setparams(params)
        w.writeframes(y.tobytes())
    return out.getvalue(), 20 * math.log10(rms * gain)

def post(path, body=None):
    req = urllib.request.Request(URL + path, data=body, method="POST",
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()

def main():
    try:
        urllib.request.urlopen(URL + "/version", timeout=3).read()
    except Exception as e:
        sys.exit(f"VOICEVOX に接続できません ({URL})。アプリを起動してください: {e}")
    os.makedirs(OUT, exist_ok=True)
    for label, text, (spd, pit, ito, vol) in LINES:
        q = json.loads(post(f"/audio_query?text={urllib.parse.quote(text)}&speaker={SPEAKER}"))
        q.update(speedScale=spd, pitchScale=pit, intonationScale=ito, volumeScale=vol)
        wav = post(f"/synthesis?speaker={SPEAKER}", json.dumps(q).encode())
        wav, db = normalize(wav)
        path = os.path.join(OUT, f"{label}.wav")
        with open(path, "wb") as f:
            f.write(wav)
        print(f"saved {os.path.normpath(path)}  ({db:.1f} dBFS)")

if __name__ == "__main__":
    main()
