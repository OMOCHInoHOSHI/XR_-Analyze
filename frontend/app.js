// キー操作:
//   m        : モードの円盤を開く (単体鑑定 / 広域鑑定 / 戦闘力測定 / 調整)。
//              数字で即確定 / ←↑↓→ で選び Enter で確定。調整モード中も効く
//   ←↑↓→    : 単体鑑定と戦闘力測定で対象を選び替える(その向きにある最も近い検出へ)
//              戦闘力測定の候補は人と動物だけで、それ以外は枠も出ない
//   Enter    : 選んでいる対象を固定 / 固定を解除 (単体鑑定は説明も開く。戦闘力測定は固定してから測る)
//   Esc      : 選択・固定を解除して照準ベースに戻す
//   説明ウィンドウ表示中: Enter/Esc でウィンドウを閉じる (それ以外のキーは無効)
//   c        : 調整モードの出入り(ズーム・切り抜き位置・保存はこの中だけ)
//   d        : デバッグ映像のON/OFF (AR表示は OFF にして黒背景+枠だけにする)
//   1〜6     : 枠の意匠(デザイン)を切替 ※デバッグ用。意匠決定後に削除する
// 音声コマンド (マイクで聞き取る。理由: docs/adr/0045-voice-commands.md):
//   「モード変更」         : 円盤を開く (声で開いたときは 6 秒で閉じる)
//   「たんたいかんてい」「いち」 / 「こういきかんてい」「に」 : 円盤が開いているときだけ鑑定法を確定
//   「鑑定」               : 単体鑑定で照準の対象を固定して鑑定 (固定中なら照準の対象へ移す)
//   「とじる」             : 円盤 / 鑑定ウィンドウを閉じる
//   「終了」               : アプリを終了する (いつでも)
//   鑑定ウィンドウが開いている間は「とじる」「終了」だけを受け付ける
// 調整モード中:
//   ←↑↓→    : 切り抜き位置(表示位置)の移動
//   + / = / -: デジタルズームの増減
//   f / v    : 円盤と鑑定ウィンドウの文字サイズ (f=大きく v=小さく、保存される)
//   0        : ズーム・位置・文字サイズをリセット / s : 現在のズーム/位置を保存
//   m        : モードの円盤を開く。鑑定法を選べばそのまま調整を抜けられる
// ズーム/位置はサーバ側のカメラ切り抜きを動かすので、映像も検出枠も一緒に動く。
// 調整を 'c' の中へ隔離したのは、矢印キーを対象の選択に譲るため
// (理由: docs/adr/0019-key-binding-policy-v2.md)
// 鑑定法/選択/固定はこのページだけで完結させる (理由: docs/adr/0010-client-side-display-policy.md)
const stage = document.getElementById("stage");
const video = document.getElementById("video");
const reconnect = document.getElementById("reconnect");
const overlay = document.getElementById("overlay");
const hud = document.getElementById("hud");
const pState = document.getElementById("p-state");
const pModeName = document.getElementById("p-modename");
const calibGuide = document.getElementById("calib-guide");
const pMsg = document.getElementById("p-msg");
const reticle = document.getElementById("reticle");
const wheel = document.getElementById("wheel");
const explainWin = document.getElementById("explain");
const eName = document.getElementById("e-name");
const eBody = document.getElementById("e-body");
const eWait = document.getElementById("e-wait");
const scoutEl = document.getElementById("scout");
const sValue = scoutEl.querySelector(".s-value");
const sTier = scoutEl.querySelector(".s-tier");
let showVideo = true;

const STEP_ZOOM = 0.1;
const STEP_OFFSET = 0.01;

// --- UIの拡大率 (円盤と鑑定ウィンドウ) ---------------------------------------
// ズーム/位置がサーバ側のカメラ値なのに対し、文字の大きさは見ている画面(グラス)
// 固有の値なので localStorage に置く。サーバへは保存しない。
const UI_SCALE_KEY = "ui-scale";
const UI_SCALE_MIN = 0.7;
const UI_SCALE_MAX = 1.5;
const STEP_UI_SCALE = 0.05;

function loadUiScale() {
  // サイトデータを遮断した設定では localStorage に触れること自体が例外になる。
  // ここはトップレベルから呼ばれるため、握り潰さないと起動ごと止まる
  // (モードの復元と同じ扱い: docs/adr/0029-mode-persistence.md)。
  let raw = null;
  try {
    raw = localStorage.getItem(UI_SCALE_KEY);
  } catch {}
  const v = parseFloat(raw);
  if (Number.isNaN(v)) return 1.0;
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, v));
}

function applyUiScale(v) {
  // 0.05 刻みで丸めないと 1.1000000000000001 のような値が localStorage に残る
  const s = Math.round(Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, v)) * 100) / 100;
  uiScale = s;
  stage.style.setProperty("--ui-scale", s);
  // 保存できなくても表示は済んでいる。覚えられないだけなので黙って続ける。
  try {
    localStorage.setItem(UI_SCALE_KEY, String(s));
  } catch {}
  return s;
}

let uiScale = loadUiScale();
applyUiScale(uiScale);

// --- モード -----------------------------------------------------------------
// 単体鑑定: 常に1件だけ枠を出す。矢印で対象を選び替え、Enter で固定する。
// 広域鑑定: 信頼度の高い順に最大10件を出す(既定。従来の挙動に近い)。
// 戦闘力測定: 単体鑑定と同じ操作で、人と動物だけを対象にする。照準・矢印は対象の
//             選択だけで、Enter で固定してから値を測る (理由: docs/adr/0052-power-level-scouter-mode.md)。
const MODE_SINGLE = "single";
const MODE_MULTI = "multi";
const MULTI_MAX = 10;
const MODE_SCOUT = "scout";
// 調整は鑑定法ではないが、利用者から見れば「今どのモードにいるか」は同じ問いなので
// 円盤に並べる (理由: docs/adr/0021-mode-wheel-with-calibration.md)
const MODE_CALIB = "calib";
// 円盤の並び順・数字キーの割り当て・表示名はこの配列が唯一の出所。モードを
// 足すときはここに1行足せば、円盤の配置もキーも案内文も追従する。
const MODES = [
  { id: MODE_SINGLE, key: "1", num: "壱", name: "単体鑑定" },
  { id: MODE_MULTI, key: "2", num: "弐", name: "広域鑑定" },
  { id: MODE_CALIB, key: "3", num: "参", name: "調整" },
  { id: MODE_SCOUT, key: "4", num: "肆", name: "戦闘力測定" },
];
const MODE_LABEL = {};
for (const m of MODES) MODE_LABEL[m.id] = m.name;

// 直前に使っていたモードを次回の起動へ引き継ぐ。UIの拡大率(UI_SCALE_KEY、上記)と
// 同じ作法で localStorage に置く。調整は鑑定法ではなく一時的な状態なので保存の
// 対象にしない(調整モードのまま終えても次回は既定の MODE_MULTI から始まる)。
const MODE_KEY = "mode";

function loadMode() {
  // Cookie/サイトデータを遮断したブラウザ設定では localStorage へのアクセス自体が
  // 例外を投げ、トップレベルの呼び出しなので握り潰さないとスクリプト全体が
  // 止まって起動できなくなる。読めなければ既定(MODE_MULTI)へ倒す。
  try {
    const v = localStorage.getItem(MODE_KEY);
    // 無い/壊れている/未知のモードIDなら既定(MODE_MULTI)へ。測定モードも
    // 直前のモードとして復元する (理由: docs/adr/0029-mode-persistence.md)。
    return v === MODE_SINGLE || v === MODE_MULTI || v === MODE_SCOUT ? v : MODE_MULTI;
  } catch {
    return MODE_MULTI;
  }
}

let mode = loadMode();
// 直前のモードが測定なら、最初の描画から緑にする。syncScoutLook は関数宣言
// なので、定義を setMode の近くに置いてもここから呼べる (巻き上げ)。
syncScoutLook();

// --- モードの円盤 -----------------------------------------------------------
// 'm' で画面中央に開く。数字なら即確定、矢印はカーソルを動かして Enter で確定。
// 開いている間はすべてのキーを盤の操作として吸収し、本来の機能は動かさない
// (理由: docs/adr/0019-key-binding-policy-v2.md)
const WHEEL_MS = 3000;   // 無操作での自動キャンセル。キー操作のたびに延長する
// 声で開いたときの自動キャンセル。話し終えてから聞き取るまで 0.3〜1 秒ほど遅れるため、
// キーの 3 秒では言い切る前に閉じることがある (理由: docs/adr/0045-voice-commands.md)
const WHEEL_VOICE_MS = 6000;
let wheelMs = WHEEL_MS;  // 今開いている円盤の自動キャンセルまでの時間
const WHEEL_R = 34;      // 環の半径。#wheel の一辺に対する %
let wheelOpen = false;
let wheelCursor = 0;     // Enter で確定する項目 = 12時の指標に来ているもの
let wheelTimer = null;
// 盤の回転角(度)。足し引きで持つので、一周しても巻き戻らず同じ向きへ回り続ける
// (理由: docs/adr/0023-rotating-mode-wheel.md)
let wheelTurn = 0;
let wheelRotor = null;   // 項目を載せる回転体
const wheelItems = [];   // 円周上の項目。起動時に1回だけ作る

// --- 調整モード -------------------------------------------------------------
// 矢印キーを対象の選択に譲ったため、ズーム・切り抜き位置・保存は 'c' で入る
// 調整モードの中だけで効かせる (理由: docs/adr/0019-key-binding-policy-v2.md)
let calibMode = false;

// --- 説明ウィンドウ (単体鑑定の固定で開く) -----------------------------------
// 固定した対象の説明文はサーバ (/explain → Ollama) で生成する。生成は秒単位の
// 処理なので、同一ラベルはこちらでもキャッシュして再取得しない。サーバ側にも
// 同じキャッシュがあるが、重複して投げない意味でフロントの分も持つ。
let explainOpen = false;
let explainLabel = null;          // 窓を開いた対象のラベル。届いた応答が今の対象のものか判定に使う
const explainCache = new Map();   // label -> 説明文

function renderExplain() {
  explainWin.classList.toggle("on", explainOpen);
}

function openExplain(target) {
  explainOpen = true;
  explainLabel = target.label;
  eName.textContent = target.label_ja || target.label;
  const cached = explainCache.get(target.label);
  if (cached !== undefined) {
    eBody.textContent = cached;
    speak(target.label, cached);
  } else {
    eBody.textContent = "鑑定中…";
    requestExplain(target.label, target.label_ja || target.label);
  }
  renderExplain();
  repaint();  // 照準を消す(窓が中央で照準と重なるため)
}

function closeExplain() {
  stopSpeak();
  explainOpen = false;
  explainLabel = null;
  renderExplain();
  // 窓を開いている間は見失いによる自動解除を止めていた (理由:
  // docs/adr/0028-readout-holds-the-target.md)。閉じた時点で既に猶予を過ぎていれば、
  // ここで通常どおり解除する。そうしないと「窓は閉じたのに見失い状態だけ残る」になる。
  if (sel && selLostAt && Date.now() - selLostAt >= SEL_GRACE_MS) {
    const wasLocked = selLocked;
    clearSel();
    // repaint() は関数末尾で1回だけ行う。toast() ではなく setToast() を使い、
    // ここでの二重描画を避ける(見失いの猶予切れ分岐 visibleBoxes() と同じ作法)。
    setToast(wasLocked
      ? "固定を解除 ── 対象を見失いました"
      : "選択を解除 ── 対象を見失いました");
  }
  repaint();  // 消えた照準を戻す(解除した場合は上の報せも一緒に描かれる)
}

// 説明文を取りに行く。届いたときに窓が別の対象へ変わっていたら捨てる。
// 失敗は窓の中に載せる(toast も併用)。生成中・失敗とも innerHTML は使わない。
function requestExplain(label, name) {
  fetch("/explain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, ja: name }),
  })
    .then((r) => {
      if (!r.ok) {
        // 503 の detail(日本語メッセージ)をそのまま窓に載せるため拾う
        return r.json().then((d) => { throw new Error(d.detail || "鑑定に失敗しました"); });
      }
      return r.json();
    })
    .then((d) => {
      explainCache.set(d.label, d.text);
      if (explainOpen && explainLabel === d.label) {
        eBody.textContent = d.text;
        speak(d.label, d.text);
      }
    })
    .catch((err) => {
      if (!(explainOpen && explainLabel === label)) return;
      eBody.textContent = err.message || "鑑定に失敗しました";
      setToast("鑑定に失敗しました ── Ollama が起動しているか確認してください", 3000);
    });
}

// --- 鑑定文の読み上げ ---------------------------------------------------------
// 説明ウィンドウに鑑定文が出たら、それを声で読み上げる (合成はサーバの /speak)。
// 音声はあくまで補助機能なので、失敗しても説明文の表示には一切影響させない
// (取得失敗のtoastも出さない。表示さえできれば鑑定としては成立するため)。
let speakSeq = 0;        // 遅れて届いた音声を捨てるための世代番号(窓を閉じた/対象が変わった後の再生を防ぐ)

// 画面をこの PC で開いているときは、サーバに PC のスピーカーで鳴らさせる (/speak/play)。
// ブラウザの自動再生の制限を受けないので、声だけで鑑定しても鳴る。別の機器から開いた
// ときと、サーバで鳴らせない環境 (501) と分かった後は、ブラウザで鳴らす
// (理由: docs/adr/0051-server-side-speech-playback.md)。
let speakOnServer = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);

// 読み上げは 1 つの <audio> を使い回す。ブラウザ (特に Safari) は、操作 (キー・クリック)
// の最中に一度鳴らした要素にだけ、後から操作なしで鳴らすこと (声で「鑑定」と言った
// ときなど) を許す。そこで最初の操作のときに無音を鳴らして、この要素を解禁しておく
// (理由: docs/adr/0049-speech-autoplay-unlock.md)。
const speakEl = new Audio();
let speakUrl = null;          // 今 speakEl に載せている音声の URL (解放用)
let speakUnlocked = false;    // 一度でも鳴らせた (以後は操作なしでも鳴る)
let speakBlocked = false;     // 自動再生を拒否されて、鳴らせずに待っている読み上げがある
const SILENT_WAV = "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function releaseSpeakUrl() {
  if (speakUrl) {
    URL.revokeObjectURL(speakUrl);
    speakUrl = null;
  }
}
// 最後まで鳴り終えた分はその場で解放する。途中で止めた分は stopSpeak が始末する。
speakEl.addEventListener("ended", releaseSpeakUrl);

function markSpeakUnlocked() {
  speakUnlocked = true;
  speakBlocked = false;
  window.removeEventListener("keydown", unlockSpeak, true);
  window.removeEventListener("pointerdown", unlockSpeak, true);
}

// 最初のキー・クリックで speakEl を解禁する。止められて待っている読み上げがあれば、
// 無音の代わりにそれを鳴らす (止められた報せを見てクリックすれば、その場で聞ける)。
function unlockSpeak() {
  if (speakUnlocked) return;
  if (!speakBlocked) speakEl.src = SILENT_WAV;
  speakEl.play().then(markSpeakUnlocked, () => {});
}
window.addEventListener("keydown", unlockSpeak, true);
window.addEventListener("pointerdown", unlockSpeak, true);

// 音声を取りに行っている間だけ「読み上げ準備中…」を出す。声が鳴るまで数秒かかる
// ことがあり(docs/adr/0027-speech-prefetch-during-generation.md)、無表示だと
// 読み上げの有無が利用者に伝わらないため。
function setSpeakWait(on) {
  eWait.style.display = on ? "block" : "none";
}

// 画面側の読み上げの状態だけを片付ける。
function resetSpeak() {
  speakSeq++;
  speakBlocked = false;
  setSpeakWait(false);
  speakEl.pause();
  releaseSpeakUrl();
}

function stopSpeak() {
  resetSpeak();
  if (speakOnServer) fetch("/speak/stop", { method: "POST" }).catch(() => {});
}

function speak(label, text) {
  // サーバで鳴っている前の読み上げは、/speak/play が止めて差し替える。ここで
  // /speak/stop を送ると、後から届いて新しい読み上げまで止めてしまうことがある。
  resetSpeak();
  const seq = speakSeq;
  setSpeakWait(true);
  if (!speakOnServer) {
    speakInBrowser(label, text, seq);
    return;
  }
  fetch("/speak/play", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, text }),
  })
    .then((r) => {
      if (r.status === 501) {   // この環境ではサーバで鳴らせない。以後はブラウザで鳴らす
        speakOnServer = false;
        if (seq === speakSeq) speakInBrowser(label, text, seq);
        return;
      }
      if (seq === speakSeq) setSpeakWait(false);
    })
    .catch(() => {
      if (seq === speakSeq) setSpeakWait(false);
    });
}

// ブラウザで鳴らす (別の機器から開いたとき)。音声を取ってきて speakEl で鳴らす。
function speakInBrowser(label, text, seq) {
  fetch("/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, text }),
  })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("tts"))))
    .then((blob) => {
      if (seq !== speakSeq) return;   // 待つ間に窓が閉じた/対象が変わった
      setSpeakWait(false);
      releaseSpeakUrl();
      speakUrl = URL.createObjectURL(blob);
      speakEl.src = speakUrl;
      speakEl.play().then(markSpeakUnlocked, (err) => {
        // 自動再生の拒否だけは黙らずに報せる。聞こえない理由が利用者に分からないため
        if (seq !== speakSeq || err.name !== "NotAllowedError") return;
        speakBlocked = true;
        toast("読み上げがブラウザに止められました ── 画面を1回クリックすると鳴ります", 5000);
      });
    })
    .catch(() => {
      if (seq === speakSeq) setSpeakWait(false);   // 読み上げの失敗は鑑定の表示に影響させない
    });
}

// --- [DEBUG] 意匠(デザイン)の切り替え ---------------------------------------
// 枠の見た目候補を見比べる暫定機能。意匠決定後は本節・default節・themePartを削除
// (理由: docs/adr/0014-box-theme-and-dom-reuse.md)
const DEBUG_THEME_KEYS = true;
const THEMES = [
  { key: "1", id: "arcane", name: "壱:蒼の走査" },
  { key: "2", id: "grimoire", name: "弐:金の魔導書" },
  { key: "3", id: "sigil", name: "参:紫の秘術陣" },
  { key: "4", id: "legacy", name: "肆:素の緑(現行)" },
  { key: "5", id: "ring", name: "伍:白環の銘板" },
  { key: "6", id: "azure", name: "六:蒼環の菱標" },
];
// 採用する意匠。id で指す (理由: docs/adr/0014-box-theme-and-dom-reuse.md)
const DEFAULT_THEME_ID = "azure";   // 六: 蒼環の菱標
let themeIndex = Math.max(0, THEMES.findIndex((t) => t.id === DEFAULT_THEME_ID));
function setTheme(i) {
  themeIndex = i;
  stage.dataset.theme = THEMES[i].id;
  toast(`意匠: ${THEMES[i].name}`);
}
// フラグを false にしたら data-theme を付けない = ベースCSS(素の緑)に戻る。
if (DEBUG_THEME_KEYS) stage.dataset.theme = THEMES[themeIndex].id;
// --- [DEBUG] ここまで -------------------------------------------------------

// --- 対象の選択と固定 -------------------------------------------------------
// 選択(矢印で選ぶ)も固定(Enter)も、「毎フレーム決め直さずに同じ物体を追い続ける」
// 点は同じなので仕組みを共有する。トラッキングIDが無いため IoU で簡易追従する
// (理由: docs/adr/0012-lock-tracking-by-iou.md, docs/adr/0020-arrow-target-navigation.md)
const SEL_GRACE_MS = 2000;   // 見失ってもこの間は最後の枠を残す。過ぎたら自動解除
const SEL_IOU_SAME = 0.1;    // 同じラベルなら緩めに一致とみなす
const SEL_IOU_SAME_HUMAN = 0.6; // person と man など別ラベルの人は、ほぼ重なるときだけ同一とみなす
const SEL_IOU_ANY = 0.4;     // ラベルが揺れた場合は重なりを厳しく見る
let sel = null;          // 選択/固定中の枠(検出1件のコピー)。null なら照準ベース
let selLocked = false;   // true なら固定(Enter済み)、false なら選択中
let selLostAt = 0;       // 見失った時刻(ms)。0 なら追従できている
let selGraceTimer = null;  // 猶予切れの描き直し予約(再追従できたら取り消す)
let currentTarget = null;  // 単体鑑定と戦闘力測定で今表示している1件(矢印の起点・Enterの対象)

// 保存結果などの一時メッセージ。HUDはWS受信ごとに描き直されるため、
// 期限(ms)を持たせて render() 側で合成する。
let toastText = "";
let toastUntil = 0;
let lastPayload = null;  // 直近のWSペイロード(WS受信を待たずに描き直すため)
let voicePrefix = "";    // 音声コマンドを処理している間だけ、報せの頭に付ける文字
let ended = false;       // 音声の「終了」でアプリを止めた後か

// 新フレームが来ないと /ws は送信しないため、直近のペイロードで描き直す (理由: docs/adr/0010-client-side-display-policy.md)
function repaint() {
  if (lastPayload) render(lastPayload);
}

// メッセージの設定だけを行う。render() の中から呼んでも再帰しないよう、
// 描き直しを伴う toast() と分けてある。
function setToast(text, ms = 2000) {
  // 音声の操作中は、何と聞き取ったかを報せの頭に付ける (「≫ 鑑定 ── 鑑定を固定 ── 椅子」)
  toastText = voicePrefix + text;
  toastUntil = Date.now() + ms;
  // 期限切れでメッセージを消すための描き直し(新フレームが来ない場合の保険)
  setTimeout(() => { if (Date.now() >= toastUntil) repaint(); }, ms + 50);
}

function toast(text, ms = 2000) {
  setToast(text, ms);
  repaint();
}

// 調整はサーバに差分で投げるだけで、確定値は WS ペイロードの view で受け取る (理由: docs/adr/0010-client-side-display-policy.md)
function calib(body) {
  fetch("/calib", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {}); // 一時的な失敗は次のキー操作で取り戻せるので握りつぶす
}

// 現在値をサーバ側のファイルへ保存する。保存できたかどうかは調整のやり直しに
// 直結するので、こちらは結果をHUDに出す。
function saveCalib() {
  fetch("/calib/save", { method: "POST" })
    .then((r) => r.json())
    .then((d) => {
      toast(d.status === "ok" ? `saved → ${d.file}` : "save failed");
    })
    .catch(() => toast("save failed"));
}

// --- 鑑定法・円盤・調整モード・選択/固定の操作 ------------------------------
// 選択(と固定)を捨てて、照準ベースの表示に戻す。
function clearSel() {
  sel = null;
  selLocked = false;
  selLostAt = 0;
  clearTimeout(selGraceTimer);
  // 窓は固定対象の説明なので、固定が外れたら一緒に閉じる。render() の中からも
  // 呼ばれるが、closeExplain の描き直しは sel=null の後なので再帰は1段で止まる。
  if (explainOpen) closeExplain();
}

// 測定モード中は画面を緑の単色にする (#21)。意匠 (THEMES) ごとのCSSはそのまま
// 残し、CSS側で #stage の色トークン (--c / --c-lock / --c-lost) だけを上書きする。
// JSから意匠の色を書き換えると意匠を足すたびにここも直すことになるため、
// 「今どの意匠か」とは別の属性1つで切り替える。
// 調整モード中も mode は scout のままなので、緑はそのまま残る (対象の絞り込みと
// 同じ扱い。円盤の「調整」は鑑定法ではないので setMode を通らない)。
function syncScoutLook() {
  // 抜けるときは空文字を入れず属性ごと消す。[data-scout=""] が残ると CSS の
  // [data-scout="on"] に一致せず、消し忘れにも気づきにくい。
  if (mode === MODE_SCOUT) stage.dataset.scout = "on";
  else delete stage.dataset.scout;
}

function setMode(next) {
  // 選び直しただけで解除はしない。円盤を開いて確認し、そのまま確定して閉じる
  // (カーソルは今のモードから始まるので Enter の空打ちになる) のは自然な操作で、
  // そこで固定が外れると「固定は明示的な解除でだけ外れる」前提が壊れる。
  if (next === mode) {
    toast(`${MODE_LABEL[next]} ── 変更なし`);
    return;
  }
  mode = next;
  syncScoutLook();
  // 保存に失敗しても鑑定そのものは成立するので、読み込みと同じく黙って諦める。
  try { localStorage.setItem(MODE_KEY, mode); } catch {}
  // モードをまたいで選択を残すと、広域鑑定中に見えない固定状態が残るため解除する。
  clearSel();
  currentTarget = null;
  // 前のモードで引いた値も残さない。表示と音は次の WS フレームを待たず、
  // モードが変わった時点で即座に止める (#19)。
  stopScoutCountUp();
  scoutReading = null;
  toast(
    next === MODE_MULTI
      ? `${MODE_LABEL[next]} ── 最大${MULTI_MAX}件`
      : next === MODE_SCOUT
      ? `${MODE_LABEL[next]} ── 人と動物だけ  ←↑↓→で対象を選択  Enterで固定して測定`
      : `${MODE_LABEL[next]} ── ←↑↓→で対象を選択  Enterで固定`
  );
}

// 円盤が「現在」として指すモード。モードと調整は排他に扱うので常に1つに決まる
// (理由: docs/adr/0021-mode-wheel-with-calibration.md)
function activeMode() {
  return calibMode ? MODE_CALIB : mode;
}

// 円盤で選んだモードを適用する。調整を選べば元のモードは覚えたまま調整へ入り、
// それ以外を選べば調整から抜ける。どちらも「選び直しただけ」なら解除はしない。
function selectMode(id) {
  if (id === MODE_CALIB) {
    if (calibMode) {
      toast("調整 ── 変更なし");
      return;
    }
    setCalibMode(true);
    return;
  }
  if (calibMode) {
    // モードを選んだので調整から抜ける。setCalibMode は終了の報せを出すため、
    // ここでは旗だけ倒して報せはモード側にまとめる。
    calibMode = false;
    if (id === mode) {
      toast(`調整を終えて ${MODE_LABEL[id]} へ`);
      return;
    }
  }
  setMode(id);
}

// 円盤の項目を作って円周上に並べる。角度は項目数から出すので、MODES に足すだけで
// 配置が追従する。12時から時計回りに等間隔(4項目なら壱=12時 / 弐=3時 / 参=6時 / 肆=9時)。
// 盤は → で左回りに回り、次の項目が12時へ滑ってくる。並びを優先して
// この向きに戻した (理由: docs/adr/0031-wheel-layout-restored.md)。
function buildWheel() {
  wheelRotor = document.createElement("div");
  wheelRotor.className = "w-rotor";
  MODES.forEach((m, i) => {
    const el = document.createElement("div");
    el.className = "w-item";
    const num = document.createElement("span");
    num.className = "w-num";
    num.textContent = m.num;
    const key = document.createElement("span");
    key.className = "w-key";
    key.textContent = m.key;
    const name = document.createElement("span");
    name.textContent = m.name;
    const now = document.createElement("span");
    now.className = "w-now";
    now.textContent = "現在";
    el.append(num, key, name, now);
    const a = ((-90 + (360 / MODES.length) * i) * Math.PI) / 180;
    el.style.left = (50 + Math.cos(a) * WHEEL_R) + "%";
    el.style.top = (50 + Math.sin(a) * WHEEL_R) + "%";
    wheelRotor.appendChild(el);
    wheelItems.push(el);
  });
  wheel.appendChild(wheelRotor);
}
buildWheel();

// 項目1つ分の角度と、その項目を 12時へ持ってくるための盤の角度。
const wheelStep = () => 360 / MODES.length;
const wheelAngleFor = (i) => -i * wheelStep();

// 隣へ1つ回す。delta は +1 が次、-1 が前。
function turnBy(delta) {
  const n = MODES.length;
  wheelCursor = (wheelCursor + delta + n) % n;
  wheelTurn -= delta * wheelStep();
}

// 円盤の見た目だけを更新する。WSペイロードに依存しないので、まだ1フレームも
// 受け取っていない状態で 'm' を押しても開ける (repaint() は payload 待ちのため)。
function renderWheel() {
  wheel.classList.toggle("on", wheelOpen);
  wheelRotor.style.transform = `rotate(${wheelTurn}deg)`;
  // 盤の回転を打ち消して、項目の文字は常に水平に保つ。
  const upright = `translate(-50%, -50%) rotate(${-wheelTurn}deg)`;
  for (let i = 0; i < wheelItems.length; i++) {
    wheelItems[i].style.transform = upright;
    wheelItems[i].classList.toggle("on", i === wheelCursor);
    wheelItems[i].classList.toggle("cur", MODES[i].id === activeMode());
  }
}

// 無操作での自動キャンセル。矢印でカーソルを動かしている間は延長する。
function bumpWheelTimer() {
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    wheelOpen = false;
    renderWheel();
    repaint();
  }, wheelMs);
}

function openWheel(ms = WHEEL_MS) {
  wheelOpen = true;
  wheelMs = ms;
  // 今いるモードが指標に来た状態で開く。Enter を空打ちしても何も変わらない。
  wheelCursor = Math.max(0, MODES.findIndex((m) => m.id === activeMode()));
  // 閉じている間は transition が働かないので、ここで直に合わせれば回らずに出る。
  wheelTurn = wheelAngleFor(wheelCursor);
  bumpWheelTimer();
  renderWheel();
  repaint();  // 照準を消す(盤の中央見出しと重なるため)
}

function closeWheel() {
  wheelOpen = false;
  clearTimeout(wheelTimer);
  renderWheel();
}

// 円盤が開いている間のキー。ここで必ず握り潰し、本来の機能は動かさない
// (理由: docs/adr/0019-key-binding-policy-v2.md)
function onWheelKey(e) {
  e.preventDefault();
  // 盤そのものを回す。→↓ で次が、←↑ で前が、12時の指標へ滑ってくる。
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    turnBy(1);
    bumpWheelTimer();
    renderWheel();
    return;
  }
  if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    turnBy(-1);
    bumpWheelTimer();
    renderWheel();
    return;
  }
  if (e.key === "Enter") {
    closeWheel();
    selectMode(MODES[wheelCursor].id);
    return;
  }
  const i = MODES.findIndex((m) => m.key === e.key);
  if (i >= 0) {
    closeWheel();
    selectMode(MODES[i].id);
    return;
  }
  // 'm' や Esc を含め、それ以外のキーは取り消しにだけ使う。
  closeWheel();
  toast("モードの選択を取り消しました");
}

function setCalibMode(on) {
  // 調整中も mode は scout のままなので setMode を通らない。円盤から調整へ
  // 入ったときも測定の表示と音を残さないよう、ここでも即座に止める (#19)。
  if (on) {
    stopScoutCountUp();
    scoutReading = null;
    // 測定は Enter で固定してから測り直す。調整から戻った描画で自動的に
    // 測定が始まらないよう、測定モードの選択・固定は調整へ入るときに外す。
    if (mode === MODE_SCOUT) clearSel();
  }
  calibMode = on;
  toast(
    on ? "調整モード ── ←↑↓→:位置  +/-:ズーム  f/v:文字サイズ  0:リセット  s:保存  m:モード  c/Esc:終了"
       : "調整モードを終了",
    on ? 3000 : 1600
  );
}

// /video の MJPEG はサーバの再起動やカメラ再接続に伴う配信の切れ目で死ぬことがある。
// img の error はストリーム1本につき1度しか上がらないため、死んだら付け直すまで
// 画面が真っ黒のまま残る。約1秒後に src を付け直して読み込ませ、復帰まで繰り返す。
// 同じ URL を付け直すとブラウザが再接続しないことがあるため、クエリに時刻を足して
// 毎回別の URL 扱いにする。
const VIDEO_SRC = "/video?annotate=0";
const VIDEO_RETRY_MS = 1000;
let videoRetryTimer = null;
let videoBroken = false;   // ストリームが死んだままか。'd' の再表示時に拾い直すかの判定に使う
function retryVideo() {
  // 連打でタイマーが積まれないよう、予約が無いときだけ1回予約する。
  if (videoRetryTimer) return;
  videoRetryTimer = setTimeout(() => {
    videoRetryTimer = null;
    // 'd' で非表示にされている間は試さない。死んだままの印(videoBroken)は残し、
    // 再表示したときに拾い直す。
    if (!showVideo || ended) return;
    videoBroken = false;
    video.src = `${VIDEO_SRC}&r=${Date.now()}`;
  }, VIDEO_RETRY_MS);
}
video.addEventListener("error", () => {
  videoBroken = true;
  retryVideo();
});

function toggleVideo() {
  showVideo = !showVideo;
  video.style.display = showVideo ? "block" : "none";
  // 生きているストリームは付け直さない(映像が一瞬途切れるだけの無駄になる)。
  // 非表示中に切れていたときだけ、再表示に合わせて拾い直す。
  if (showVideo && videoBroken) retryVideo();
}

// 単体鑑定と戦闘力測定は、照準・矢印・固定の操作を共有する。広域鑑定と調整では
// 対象を選ばない (理由: docs/adr/0052-power-level-scouter-mode.md)。
function canSelectTarget() {
  return mode === MODE_SINGLE || mode === MODE_SCOUT;
}

// 固定の報せに使う語。単体鑑定は従来どおり「鑑定」、戦闘力測定は「測定」。
function lockWord() {
  return mode === MODE_SCOUT ? "測定" : "鑑定";
}

// 矢印で対象を選び替える。選び直した対象は「選択中」であって固定ではない。
// 固定中に矢印を押したときも選択中へ戻す(固定は Enter でやり直す)。
function navigate(key) {
  if (!canSelectTarget()) {
    toast("対象の選択は単体鑑定(m→1)と戦闘力測定(m→4)のみ");
    return;
  }
  if (!lastPayload) return;
  // 戦闘力測定では人と動物だけを候補にする。ここで絞らないと、枠に出ていない
  // 対象外の物体へ矢印が飛んでしまう (理由: docs/adr/0052-power-level-scouter-mode.md)。
  const dets = measurableDetections(lastPayload.detections);
  const next = navTarget(dets, viewRect(), NAV_DIR[key]);
  if (!next) {
    toast("その向きに対象がありません");
    return;
  }
  // 測定モードでは選び直した時点で前の測定を終える。新しい対象は選んだだけで、
  // 測るのは Enter で固定してから (lockOn)。
  if (mode === MODE_SCOUT) clearScoutReading();
  sel = { ...next };
  selLocked = false;
  selLostAt = 0;
  clearTimeout(selGraceTimer);
  toast(`選択 ── ${next.label_ja || next.label}`);
}

function toggleLock() {
  if (!canSelectTarget()) {
    toast("固定は単体鑑定(m→1)と戦闘力測定(m→4)のみ");
    return;
  }
  if (sel && selLocked) {
    // 解除は「もう測らない」意思表示。測定中の値と音も止めてから選択を外す (#19)。
    if (mode === MODE_SCOUT) clearScoutReading();
    clearSel();
    toast(`${lockWord()}の固定を解除`);
    return;
  }
  // 選択中ならその対象を、選択していなければ照準が指している対象を固定する。
  lockOn(sel || currentTarget);
}

// 対象を固定する。単体鑑定は説明ウィンドウを開き、戦闘力測定は固定した対象を測る。
// Enter と音声の「鑑定」で共有する。
function lockOn(target) {
  if (!target) {
    toast("固定する対象がありません");
    return;
  }
  sel = { ...target };
  selLocked = true;
  selLostAt = 0;
  clearTimeout(selGraceTimer);
  // 測定は「固定して測る」。照準や矢印で選んでいるだけでは値も音も出さない。
  if (mode === MODE_SCOUT) {
    const next = drawScoutReading(target);
    scoutReading = next;
    if (next) {
      next.lost = false;
      startScoutCountUp(next);
    } else {
      clearScoutReading();
    }
  }
  toast(`${lockWord()}を固定 ── ${target.label_ja || target.label}`);
  // 固定した瞬間に説明ウィンドウを出す。戦闘力測定は値と対象を保持するだけの
  // モードなので、LLM の鑑定文は開かない
  // (理由: docs/adr/0052-power-level-scouter-mode.md)。
  if (mode !== MODE_SCOUT) openExplain(target);
}

// Esc は「今かかっている状態を1つ外す」。円盤 → 調整モード → 選択/固定 の順に外すが、
// 円盤と調整モードの Esc は keydown の先頭でそれぞれ処理して return しているため、
// ここへ来るのは「どちらでもない」ときだけ。調整モードの Esc を消すなら
// keydown 側 (case "c": case "Escape":) を直すこと。ここには無い。
function onEscape() {
  if (sel) {
    const wasLocked = selLocked;
    if (mode === MODE_SCOUT) clearScoutReading();
    clearSel();
    toast(wasLocked ? `${lockWord()}の固定を解除` : "選択を解除 ── 照準に戻ります");
  }
}

document.addEventListener("keydown", (e) => {
  // 修飾キー付きはブラウザ標準ショートカットなので触らない
  // (Shift は '+' の入力に要るので除外しない。理由: docs/adr/0019-key-binding-policy-v2.md)
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // 「終了」の後はサーバが止まっているので、何も受け付けない。
  if (ended) return;
  // Enter の長押し (自動リピート) は無視する。固定と解除が連続で切り替わって
  // 測定や読み上げが何度もやり直しになるのを防ぐ。押し直せば1回効く。
  if (e.repeat && e.key === "Enter") {
    e.preventDefault();
    return;
  }

  // 円盤が開いている間は、すべてのキーを盤の操作として扱う。
  if (wheelOpen) {
    onWheelKey(e);
    return;
  }

  // 説明ウィンドウが開いている間は、閉じることだけを担う。Esc が「解除」に
  // 染まっていると窓を閉じるたびに固定まで外れてしまうため、窓を閉じても
  // 選択・固定の状態は保つ (理由: docs/adr/0019-key-binding-policy-v2.md)
  if (explainOpen) {
    e.preventDefault();
    if (e.key === "Enter" || e.key === "Escape") closeExplain();
    return;
  }

  // 調整モード中は調整のキーだけを見る。鑑定の操作(Enter/矢印の選択)は動かさない。
  // 例外は 'm' で、円盤から調整を抜けるために効かせる。
  if (calibMode) {
    switch (e.key) {
      // 切り抜き位置を動かす向き。↑ なら「より上」が見えるようになる
      // (check_camera の w/a/s/d と同じ意味)。
      case "ArrowUp":
        e.preventDefault(); calib({ dy: -STEP_OFFSET });
        break;
      case "ArrowDown":
        e.preventDefault(); calib({ dy: STEP_OFFSET });
        break;
      case "ArrowLeft":
        e.preventDefault(); calib({ dx: -STEP_OFFSET });
        break;
      case "ArrowRight":
        e.preventDefault(); calib({ dx: STEP_OFFSET });
        break;
      case "+": case "=":
        calib({ dzoom: STEP_ZOOM });
        break;
      case "-":
        calib({ dzoom: -STEP_ZOOM });
        break;
      case "0":
        calib({ reset: true });
        applyUiScale(1.0);
        toast("調整をリセットしました (文字サイズも既定へ)");
        break;
      // UIの文字サイズ。'+/-' はズームに取られているので隣の f/v を当てる。
      case "f":
        toast(`文字サイズ ${applyUiScale(uiScale + STEP_UI_SCALE)}`);
        break;
      case "v":
        toast(`文字サイズ ${applyUiScale(uiScale - STEP_UI_SCALE)}`);
        break;
      case "s":
        saveCalib();
        break;
      case "c": case "Escape":
        setCalibMode(false);
        break;
      // 円盤に調整を載せた以上、そこから戻れないと入口だけ片道になる。鑑定の操作で
      // 調整中も効くのは 'm' だけ (理由: docs/adr/0021-mode-wheel-with-calibration.md)
      case "m":
        openWheel();
        break;
      // 映像のON/OFFは調整と直交する(映像を見ながら合わせる)ので調整中も効かせる。
      case "d":
        toggleVideo();
        break;
      default:
        // [DEBUG] 意匠は調整中も見比べたい。意匠決定後はこの節ごと削除する。
        if (DEBUG_THEME_KEYS) {
          const i = THEMES.findIndex((t) => t.key === e.key);
          if (i >= 0) setTheme(i);
        }
    }
    return;
  }

  switch (e.key) {
    case "m":
      openWheel();
      break;
    case "c":
      setCalibMode(true);
      break;
    case "ArrowUp": case "ArrowDown": case "ArrowLeft": case "ArrowRight":
      e.preventDefault();
      navigate(e.key);
      break;
    case "Enter":
      e.preventDefault();
      toggleLock();
      break;
    case "Escape":
      onEscape();
      break;
    case "d":
      toggleVideo();
      break;
    // 調整は 'c' の中だけに置いた。押し間違いを黙って捨てず行き先を案内する。
    case "+": case "=": case "-": case "0": case "s": case "f": case "v":
      toast("ズーム・位置・文字サイズの調整は 'c' で調整モードへ");
      break;
    default:
      // [DEBUG] 意匠の切り替え。意匠決定後はこの節ごと削除する。
      if (DEBUG_THEME_KEYS) {
        const i = THEMES.findIndex((t) => t.key === e.key);
        if (i >= 0) setTheme(i);
      }
  }
});

const signed = (v) => (v < 0 ? "" : "+") + v.toFixed(2);

// 2つの正規化bboxの IoU(重なり具合)。ロック対象の追従に使う。
function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const uni = a.w * a.h + b.w * b.h - inter;
  return uni > 0 ? inter / uni : 0;
}

// 映像が実際に占める矩形(レターボックスを除いた領域)。枠はこの矩形基準で配置する
// (理由・実測値: docs/adr/0013-overlay-coordinate-basis.md)
function viewRect() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const s = lastPayload && lastPayload.source_size;
  if (!s || !s.w || !s.h) return { x: 0, y: 0, w: W, h: H };
  const scale = Math.min(W / s.w, H / s.h);
  const vw = s.w * scale, vh = s.h * scale;
  return { x: (W - vw) / 2, y: (H - vh) / 2, w: vw, h: vh };
}

// 戦闘力測定では人と動物だけを枠・照準・矢印の候補にする。対象外の物体は
// 枠を出さず、照準も矢印も拾わない (理由: docs/adr/0052-power-level-scouter-mode.md)。
// 引数の配列は書き換えず、絞り込んだ新しい配列を返す(絞り込みが無いときはそのまま)。
function measurableDetections(dets) {
  if (mode !== MODE_SCOUT) return dets;
  return dets.filter((d) => PowerLevel.isMeasurable(d.label));
}

// 画面中心からの距離を「表示ピクセル」で測る (理由: docs/adr/0011-gaze-target-selection.md)
function centerDistPx(d, r) {
  const dx = (d.x + d.w / 2 - 0.5) * r.w;
  const dy = (d.y + d.h / 2 - 0.5) * r.h;
  return Math.hypot(dx, dy);
}

// 照準に入らなかった場合に拾う範囲。表示領域の短辺に対する比
// (理由: docs/adr/0011-gaze-target-selection.md)
const GAZE_RADIUS = 0.25;

// 単体鑑定と戦闘力測定で表示する1件 = 「今見ているもの」。
//   1. 画面中心(照準)を含む検出。複数あれば面積の小さい方(より具体的な対象)
//   2. 無ければ、照準から GAZE_RADIUS 以内で最も近い検出
//   3. どちらも無ければ null (枠を出さない)
function gazeTarget(dets, r) {
  let hit = null;
  for (const d of dets) {
    if (d.x <= 0.5 && 0.5 <= d.x + d.w && d.y <= 0.5 && 0.5 <= d.y + d.h) {
      if (!hit || d.w * d.h < hit.w * hit.h) hit = d;
    }
  }
  if (hit) return hit;

  const limit = GAZE_RADIUS * Math.min(r.w, r.h);
  let best = null, bestDist = Infinity;
  for (const d of dets) {
    const dist = centerDistPx(d, r);
    if (dist > limit) continue;
    // 同距離なら信頼度の高い方。ちらつきの原因になる同点を残さない。
    if (dist < bestDist || (dist === bestDist && best && d.confidence > best.confidence)) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

// --- 矢印による対象の選び替え -----------------------------------------------
// 画面座標での向き。↑ が -y。
const NAV_DIR = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};
// 進む向きから横にずれた分をどれだけ嫌うか。大きいほど「まっすぐ隣」を選ぶ
const NAV_CROSS_WEIGHT = 2;
// 中心がほぼ同じものを「その向きにある」と扱わないための最小値(表示ピクセル)
const NAV_MIN_PX = 2;
// 横ずれを許す上限。前進量の何倍まで「その向きにある」と認めるか(2 = 約63°)。
// 減点だけで足切りしないと、真横に大きく離れた検出が「わずかに前」という理由で
// 勝ってしまう。前進 5px・横 278px の検出が、前進 400px の真上の検出に勝つ事象を
// テストで確認した (理由: docs/adr/0020-arrow-target-navigation.md)
const NAV_CONE = 2;

// 今の対象(無ければ照準)から見て、指定の向きにある最も近い検出を返す。
// 距離は表示ピクセルで測る (理由: docs/adr/0011-gaze-target-selection.md)。
// 半径 (GAZE_RADIUS) では絞らない。矢印は「意図して選びに行く」操作なので、
// 照準から遠い対象へも届かせる (理由: docs/adr/0020-arrow-target-navigation.md)
function navTarget(dets, r, dir) {
  if (!dir) return null;
  const ux = dir[0], uy = dir[1];
  const cur = currentTarget;
  const cx = (cur ? cur.x + cur.w / 2 : 0.5) * r.w;
  const cy = (cur ? cur.y + cur.h / 2 : 0.5) * r.h;
  let best = null, bestScore = Infinity;
  for (const d of dets) {
    const px = (d.x + d.w / 2) * r.w, py = (d.y + d.h / 2) * r.h;
    const main = (px - cx) * ux + (py - cy) * uy;             // 進む向きの成分
    if (main <= NAV_MIN_PX) continue;   // 真横・後ろ・自分自身は候補にしない
    const cross = Math.abs((px - cx) * uy - (py - cy) * ux);  // 横にずれた分
    if (cross > main * NAV_CONE) continue;   // 向きから外れすぎたものは候補にしない
    const score = main + cross * NAV_CROSS_WEIGHT;
    // 同点なら信頼度の高い方。ちらつきの原因になる同点を残さない。
    if (score < bestScore || (score === bestScore && best && d.confidence > best.confidence)) {
      bestScore = score;
      best = d;
    }
  }
  return best;
}

// 選択/固定中の枠に対応する検出を探す。ラベル一致を優先し、揺れたら重なりで拾い直す
// (理由: docs/adr/0012-lock-tracking-by-iou.md)
function trackSel(dets) {
  let same = null, sameIou = 0, any = null, anyIou = 0;
  for (const d of dets) {
    const v = iou(d, sel);
    if (d.label === sel.label && v > sameIou) { sameIou = v; same = d; }
    if (v > anyIou) { anyIou = v; any = d; }
  }
  if (same && sameIou >= SEL_IOU_SAME) return same;
  if (any && anyIou >= SEL_IOU_ANY) return any;
  return null;
}

// 実際に描く検出のリストを決める。_state は枠の見た目("picked"/"locked"/"lost")用。
function visibleBoxes(dets, r) {
  // 戦闘力測定は人と動物だけを候補にする。枠・照準・追従(trackSel/gazeTarget)の
  // すべてを絞った配列に対して行う (理由: docs/adr/0052-power-level-scouter-mode.md)。
  const targets = measurableDetections(dets);

  if (mode === MODE_MULTI) {
    currentTarget = null;
    return [...targets].sort((a, b) => b.confidence - a.confidence).slice(0, MULTI_MAX);
  }

  if (sel) {
    const hit = trackSel(targets);
    if (hit) {
      sel = { ...hit };   // 追従できたので枠を更新
      selLostAt = 0;
      clearTimeout(selGraceTimer);  // 戻ってきたので猶予切れの予約は不要
    } else if (!selLostAt) {
      selLostAt = Date.now();
      // 新フレームが来なくても猶予切れで解除されるよう、期限後の描き直しを予約する。
      selGraceTimer = setTimeout(repaint, SEL_GRACE_MS + 50);
    } else if (!explainOpen && Date.now() - selLostAt >= SEL_GRACE_MS) {
      // 窓(読み上げ中の説明ウィンドウ)が開いている間は自動解除しない。対象が
      // カメラから外れても、開いている間は鑑定を継続中として扱う
      // (理由: docs/adr/0028-readout-holds-the-target.md)。窓を閉じたときの
      // 解除は closeExplain() 側で行う。
      const wasLocked = selLocked;
      // 測定モードでは「測定の固定」と名乗る。単体鑑定の文言は変えない。
      const lockedText = mode === MODE_SCOUT ? "測定の固定" : "固定";
      clearSel();
      // render 中なので描き直しはしない
      setToast(wasLocked
        ? `${lockedText}を解除 ── 対象を見失いました`
        : "選択を解除 ── 対象を見失いました");
    }
    if (sel) {
      currentTarget = sel;
      const state = selLostAt ? "lost" : selLocked ? "locked" : "picked";
      return [{ ...sel, _state: state }];
    }
  }

  currentTarget = gazeTarget(targets, r);
  return currentTarget ? [currentTarget] : [];
}

// --- 戦闘力の抽選と表示 (#18 / #19) -----------------------------------------
// 固定した対象に値が付いたら1回だけ引き、同じ対象を追従している間は同じ値を保つ
// (理由: docs/adr/0052-power-level-scouter-mode.md)。値を引くのは #18、カウント
// アップ・電子音・位置決めは #19 の担当。
// 測定値は固定中だけ持つ。照準や矢印で選んでいるだけでは null のまま。
let scoutReading = null;   // { label, box, power, tier, unmeasurable, physique, lost, settled }

// カウントアップは約1.5秒で 0 から測定値まで駆け上がる。計測不能は値を持たない
// ため、上限 (SCOUT_MAX) まで駆け上がってから「計測不能」へ切り替える (#20)。
// イージングは「速く上がって最後に緩む」3次曲線 (1 - (1 - t)^3)。
const SCOUT_COUNT_MS = 1500;
const SCOUT_VISION_MS = 3600;         // 人のカウントアップ時間 (段階2の画像判定の待ちを埋める)
const SCOUT_VISION_TIMEOUT_MS = 8000; // /physique fetch の安全弁。表示自体は 3.6 秒で確定する
const SCOUT_MAX = 999999;
const SCOUT_TICK_MS = 70;       // 測定中のクリック音の間隔
const SCOUT_TICK_FREQ = 880;    // 測定中のクリック音
const SCOUT_TICK_GAIN = 0.03;
const SCOUT_SETTLE_GAIN = 0.05; // 確定音 (控えめ)
const SCOUT_FAULT_MS = 2800;    // 故障表示 (ひび割れ・ノイズ・計測不能) を出す時間
const SCOUT_FAULT_GAIN = 0.05;  // 故障のノイズのピーク (確定音と同じくらい)

let scoutAnim = null;      // カウントアップ中 { start, duration, to, raf, reading }
let scoutAudio = null;     // AudioContext。最初のカウントアップで遅延生成する
let scoutTickTimer = null; // 測定中のクリック音の setInterval
let scoutToneTimers = [];  // 停止時に取り消す、未発火の setTimeout
const scoutVoices = new Set();  // 鳴っているオシレータ。停止時に確実に止める

// 対象の枠だけを写し取る。_state や confidence は追従の判定に要らない。
function scoutBoxOf(target) {
  return { x: target.x, y: target.y, w: target.w, h: target.h };
}

// 読取値を新しく引く。人なら体格の分類ごとの確率、動物なら表の基礎値。
// 動物で表に無いラベルは測定対象外なので null を返す (呼び出し側で値を落とす)。
function drawScoutReading(target) {
  const physique = PowerLevel.humanClassOf(target.label);
  const v = physique !== null
    ? PowerLevel.drawHumanPower(physique)
    : PowerLevel.drawAnimalPower(target.label, target);
  if (!v) return null;
  return {
    label: target.label,
    box: scoutBoxOf(target),
    power: v.power,
    tier: v.tier,
    // 人だけが計測不能を持つ。動物は必ず値が出る。
    unmeasurable: v.unmeasurable === true,
    // 画像での体格判定 (#24) が分類を差し替えられるよう、人が使ったキーを残す。
    physique,
  };
}

// 今の読取値と対象が同じものか。枠の重なりが同じ対象とみなせる範囲で、かつ
// ラベルが同じか、両方とも人なら同じ対象として扱う。YOLOE-pf が同じ人物に
// person と man を重ねて出す場合に、値がちらつくのを防ぐ (ADR-0052 の「未確認」)。
function isSameScoutTarget(reading, target) {
  if (iou(reading.box, target) < SEL_IOU_SAME) return false;
  if (reading.label === target.label) return true;
  // ラベルが違う人どうしは、ほぼ同じ位置に重なるときだけ同一人物とみなす。
  // 緩い閾値のままだと、近くに立つ別の人へ視線を移しても値が引き継がれてしまう。
  return PowerLevel.humanClassOf(reading.label) !== null
    && PowerLevel.humanClassOf(target.label) !== null
    && iou(reading.box, target) >= SEL_IOU_SAME_HUMAN;
}

// --- 電子音 (WebAudio で自作) ------------------------------------------------
// 作品固有の効果音は使わず、矩形波のクリックと2音だけをその場で組み立てる。
// AudioContext は最初のカウントアップまで作らない (起動時の音の許可を増やさない)。
function scoutAudioContext() {
  if (scoutAudio) return scoutAudio;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  // 音を出せない環境では黙って諦める。表示は音に依存せず動かす。
  if (!Ctor) return null;
  try {
    scoutAudio = new Ctor();
  } catch {
    scoutAudio = null;
  }
  return scoutAudio;
}

// 自動再生制限で AudioContext が止まっている間は、キー操作のたびに再開を試す。
// 既存の keydown ハンドラとは別に1つ足し、そちらの分岐には触れない。
function resumeScoutAudio() {
  if (scoutAudio && scoutAudio.state === "suspended") {
    // 再開できなくても表示は止めない。失敗は黙って捨てる。
    scoutAudio.resume().catch(() => {});
  }
}
document.addEventListener("keydown", resumeScoutAudio);

// 1音を鳴らす。from と to が違えばスイープ。ゲインは立ち上がり・立ち下がりを
// 短くランプして、ぶつっというクリックノイズを避ける。
function playScoutTone(from, to, durMs, type, peak) {
  const ctx = scoutAudioContext();
  // 自動再生制限で止まっている間は予約しない。再開した瞬間に溜まった音が
  // 一斉に鳴るのを防ぐ (次のキー操作で resume してから鳴り始める)。
  if (!ctx || ctx.state !== "running") return;
  try {
    const t0 = ctx.currentTime;
    const end = t0 + durMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t0);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, end);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    // 予定より少し後に止め、最後のランプが切れずに残らないようにする。
    osc.stop(end + 0.02);
    scoutVoices.add(osc);
    // 鳴り終えたものは集合から外す。停止時にまとめて止める対象を増やし続けない。
    osc.addEventListener("ended", () => scoutVoices.delete(osc));
  } catch {
    // ノードの生成・接続に失敗しても表示は止めない。
  }
}

// 停止時に取り消せるよう、未発火のタイマーを控えておく。
function scoutLater(fn, ms) {
  const id = setTimeout(() => {
    scoutToneTimers = scoutToneTimers.filter((t) => t !== id);
    fn();
  }, ms);
  scoutToneTimers.push(id);
}

function stopScoutTick() {
  if (scoutTickTimer !== null) {
    clearInterval(scoutTickTimer);
    scoutTickTimer = null;
  }
}

// 測定中・確定音・鳴っているオシレータをすべて止める。
function stopScoutSound() {
  stopScoutTick();
  for (const id of scoutToneTimers) clearTimeout(id);
  scoutToneTimers = [];
  for (const osc of scoutVoices) {
    // 停止済み・停止予定済みのものに stop() を重ねても例外は握り潰す。
    try { osc.stop(); } catch {}
  }
  scoutVoices.clear();
}

// 測定中のクリック音。短い矩形波を一定間隔で鳴らす。
function startScoutTick() {
  const ctx = scoutAudioContext();
  if (!ctx) return;
  resumeScoutAudio();
  const tick = () => playScoutTone(SCOUT_TICK_FREQ, SCOUT_TICK_FREQ, 20, "square", SCOUT_TICK_GAIN);
  tick();
  scoutTickTimer = setInterval(tick, SCOUT_TICK_MS);
}

// 確定音。計測不能のときは上昇音の代わりに下降させて振り切れを伝える。
// そのあと故障のノイズ・ひび割れを重ねる (#20)。
function playScoutSettleSound(reading) {
  if (reading.unmeasurable) {
    playScoutTone(1200, 300, 260, "sine", SCOUT_SETTLE_GAIN);
    return;
  }
  playScoutTone(1320, 1320, 70, "square", SCOUT_SETTLE_GAIN);
  scoutLater(() => playScoutTone(1760, 1760, 90, "square", SCOUT_SETTLE_GAIN), 80);
}

// 減衰する白色ノイズを1発鳴らす。AudioBuffer に乱数を直接埋めるので、音源
// ファイルは要らない。鳴らせない環境では何もしない (表示は音に依存しない)。
function playScoutNoiseBurst(durSec, peak) {
  const ctx = scoutAudioContext();
  // 自動再生制限で止まっている間は予約しない (playScoutTone と同じ扱い)。
  if (!ctx || ctx.state !== "running") return;
  try {
    const rate = ctx.sampleRate;
    const len = Math.max(1, Math.floor(rate * durSec));
    const buffer = ctx.createBuffer(1, len, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      // 終端へ向かって落とす。二乗すると最初だけ強く「バリッ」と鳴る。
      const decay = 1 - i / len;
      data[i] = (Math.random() * 2 - 1) * decay * decay;
    }
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buffer;
    // ぶつっというクリックを避けるため、立ち上がりだけ数ミリ秒で絞る。
    const t0 = ctx.currentTime;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.004);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
    scoutVoices.add(src);
    // 鳴り終えたものは集合から外す。停止時は stopScoutSound() が stop() する。
    src.addEventListener("ended", () => scoutVoices.delete(src));
  } catch {
    // ノードの生成・接続に失敗しても表示は止めない。
  }
}

// 故障音。長めのノイズに短い第二のバーストを重ねて「ひび割れ」らしくする。
function playScoutFaultNoise() {
  playScoutNoiseBurst(0.35, SCOUT_FAULT_GAIN);
  scoutLater(() => playScoutNoiseBurst(0.12, SCOUT_FAULT_GAIN * 0.6), 120);
}

// --- 測定値の読み上げ (#22) と階層の反応 (#23) ------------------------------
// カウントアップが止まったら「戦闘力……五万三千」と読み上げ、続けて階層ごとの
// 反応の台詞を1文読み上げる。数値は毎回変わるため /speak へ store:false を付け、
// メモリ・ディスクのキャッシュに載せない。反応は文面が固定の台詞を階層ごとに
// 何文か持つだけなので、store:true でキャッシュしてよい
// (理由: docs/adr/0039-speak-persistent-cache.md / docs/adr/0052-power-level-scouter-mode.md)。
// 説明ウィンドウ用の speak()/speakSeq/speakAudio とは状態を分ける。両モードは
// 排他なので、音が重なることはない。
let scoutSpeechSeq = 0;
// { seq, number: entry|null, reaction: entry|null, playing: "number"|"reaction"|null }
// entry は { seq, url, audio, ready, playOnReady, failed }。数値と反応は並行して
// 先読みし、再生は数値の ended から反応へつなぐ。
let scoutSpeech = null;

// 1本分の URL を解放する。
function revokeScoutSpeechUrl(entry) {
  if (entry.url) {
    URL.revokeObjectURL(entry.url);
    entry.url = null;
  }
}

// 1本分の音声を止めて解放する。停止経路と再生待ちの取り消しで使う。
function stopScoutSpeechEntry(entry) {
  entry.playOnReady = false;
  if (entry.audio) {
    entry.audio.pause();
    entry.audio = null;
  }
  revokeScoutSpeechUrl(entry);
}

// 鳴っている数値と反応の音声を両方止め、遅れて届いた応答も捨てる。既存の
// stopSpeak と同じ作法で、世代番号 (seq) を進めてから pause と解放を行う。
function stopScoutSpeech() {
  scoutSpeechSeq++;
  const group = scoutSpeech;
  scoutSpeech = null;
  // 用意中 (まだ鳴っていない) の再生も、id を付けて捨てる。scoutServerSpeaking は
  // 鳴らし始めたときしか立たないため、先読みだけ進んだ状態もここで拾う。
  const serverId = group && group.serverId;
  if (scoutServerSpeaking || serverId) {
    scoutServerSpeaking = false;
    // 付けないと、サーバの処理順が入れ替わったときに前の測定の音声が新しい測定の
    // 後に鳴る (ADR-0051 と同じ理由)。
    const body = serverId ? JSON.stringify({ id: serverId }) : "{}";
    fetch("/speak/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    }).catch(() => {});
  }
  if (!group) return;
  if (group.number) stopScoutSpeechEntry(group.number);
  if (group.reaction) stopScoutSpeechEntry(group.reaction);
}

// 1本分の合成を先読みする。カウントアップは約1.5秒なので、その間に合成が終われば
// 停止と同時に鳴らせる。失敗は黙って諦める (表示・音に影響させない)。
function fetchScoutSpeechEntry(seq, slot, label, text, store) {
  const entry = {
    seq, url: null, audio: null, ready: false, playOnReady: false, failed: false,
  };
  fetch("/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label, text, store }),
  })
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("tts"))))
    .then((blob) => {
      // 待つ間に次の対象へ移った/止めた。URL はまだ作っていないので捨てるだけ。
      if (entry.seq !== scoutSpeechSeq) return;
      entry.url = URL.createObjectURL(blob);
      entry.ready = true;
      if (entry.playOnReady) playScoutSpeechNow(entry);
    })
    .catch(() => {
      if (entry.seq !== scoutSpeechSeq) return;
      entry.failed = true;
      entry.playOnReady = false;
      const group = scoutSpeech;
      if (!group || group.seq !== entry.seq) return;
      // 数値が取れなかったら、数値を待たずに反応だけを鳴らす。
      // 反応が取れなかったら、待っていた再生を終える。
      if (slot === "number" && group.playing === "number" && !entry.audio) {
        playScoutReaction(group);
      } else if (slot === "reaction" && group.playing === "reaction" && !entry.audio) {
        finishScoutSpeech(group);
      }
    });
  return entry;
}

// カウントアップの裏で数値と反応を並行して頼んでおく。計測不能 (振り切れ) は
// 数値を持たないので反応だけを取る。キャッシュに載せるのは反応の側だけ。
// 画面をこの PC で開いているときは、サーバに用意だけさせて PC のスピーカーで鳴らす
// (ブラウザの自動再生の制限を受けない。理由: docs/adr/0051-server-side-speech-playback.md)。
function scoutSpeechItems(reading) {
  const items = [];
  // 数値は値ごとに文が変わるので永続キャッシュに載せない。
  if (!reading.unmeasurable) {
    items.push({
      slot: "number", label: "scout-number",
      text: "戦闘力……" + PowerLevel.numberToJapanese(reading.power), store: false,
    });
  }
  // 反応は階層ごとの台詞から1つ選ぶ。文面が固定なのでキャッシュに載せる。
  // 「たったの5か」のように値に条件のある台詞があるため、実測値も渡す。
  const reaction = PowerLevel.pickScoutReaction(reading.tier, reading.power);
  if (reaction) {
    items.push({
      slot: "reaction", label: reaction.label, text: reaction.text, store: true,
    });
  }
  return items;
}

// サーバで鳴らしている測定の読み上げがあるか (止めるときに /speak/stop を送るかの判断)。
let scoutServerSpeaking = false;

function prefetchScoutSpeech(reading) {
  stopScoutSpeech();
  const seq = scoutSpeechSeq;
  const group = { seq, number: null, reaction: null, playing: null, serverId: null, reading };
  scoutSpeech = group;
  if (speakOnServer) {
    prepareScoutSpeechOnServer(group, reading);
    return;
  }
  startScoutBrowserPrefetch(group, reading);
}

function startScoutBrowserPrefetch(group, reading) {
  for (const it of scoutSpeechItems(reading)) {
    group[it.slot] = fetchScoutSpeechEntry(group.seq, it.slot, it.label, it.text, it.store);
  }
}

function prepareScoutSpeechOnServer(group, reading) {
  const id = `${Date.now()}-${group.seq}`;
  group.serverId = id;
  const fallBack = (noServer) => {
    if (noServer) speakOnServer = false;
    // 待つ間に止めた・次の対象へ移った場合は何もしない。
    if (scoutSpeech !== group || group.seq !== scoutSpeechSeq || !group.serverId) return;
    group.serverId = null;
    startScoutBrowserPrefetch(group, reading);
    // すでに鳴らす段階まで進んでいたら、ブラウザで鳴らし直す。
    if (group.playing === "server") {
      group.playing = null;
      playScoutSpeech();
    }
  };
  fetch("/speak/scout/prepare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id,
      items: scoutSpeechItems(reading).map(({ label, text, store }) => ({ label, text, store })),
    }),
  })
    .then((r) => {
      if (r.status === 501) fallBack(true);   // この環境ではサーバで鳴らせない
      else if (!r.ok) fallBack(false);
    })
    .catch(() => fallBack(false));
}

// 先読みが届いた時点の再生。二重再生を防ぐため、entry.audio があれば何もしない。
// 数値の ended で反応へ進む。停止後は seq が変わるので、遅れて ended が
// 発火しても反応は鳴らない。
function playScoutSpeechNow(entry) {
  const group = scoutSpeech;
  if (!group || group.seq !== scoutSpeechSeq || entry.seq !== group.seq) return;
  if (!entry.url || entry.audio) return;
  const slot = group.number === entry ? "number" : "reaction";
  entry.playOnReady = false;
  group.playing = slot;
  const a = new Audio(entry.url);
  entry.audio = a;
  // 最後まで鳴り終えた分はその場で解放する。途中で止めた分は stopScoutSpeech が始末する。
  a.addEventListener("ended", () => {
    if (entry.audio === a) entry.audio = null;
    revokeScoutSpeechUrl(entry);
    if (scoutSpeech !== group || group.seq !== scoutSpeechSeq) return;
    if (group.playing !== slot) return;
    if (slot === "number") playScoutReaction(group);
    else finishScoutSpeech(group);
  });
  a.play().catch(() => {
    // 自動再生が拒否されても黙って諦める。数値が鳴らせないなら反応だけに進む。
    if (scoutSpeech !== group || group.seq !== scoutSpeechSeq) return;
    if (group.playing !== slot || entry.audio !== a) return;
    entry.audio = null;
    revokeScoutSpeechUrl(entry);
    if (slot === "number") playScoutReaction(group);
    else finishScoutSpeech(group);
  });
}

// 数値の再生が終わったら (または数値が無い・取れなかったら) 反応へ進む。
// 反応の先読みがまだなら、届いた時点で鳴らす。
function playScoutReaction(group) {
  if (scoutSpeech !== group || group.seq !== scoutSpeechSeq) return;
  group.playing = "reaction";
  const entry = group.reaction;
  if (!entry || entry.failed) {
    finishScoutSpeech(group);
    return;
  }
  if (entry.ready) playScoutSpeechNow(entry);
  else entry.playOnReady = true;
}

// 反応まで鳴り終えた (または鳴らせなかった)。次の測定に備えて状態を空にする。
function finishScoutSpeech(group) {
  if (scoutSpeech !== group) return;
  scoutSpeech = null;
  group.playing = null;
}

// カウントアップ完了時に呼ぶ。数値の先読みが届いていれば即再生、まだなら届いた
// 時点で鳴らし、その ended で反応へ進む。数値が無い・失敗したときは反応だけを鳴らす。
function playScoutSpeech() {
  const group = scoutSpeech;
  if (!group || group.seq !== scoutSpeechSeq || group.playing) return;
  if (group.serverId) {
    playScoutSpeechOnServer(group);
    return;
  }
  const number = group.number;
  if (number && !number.failed) {
    group.playing = "number";
    if (number.ready) playScoutSpeechNow(number);
    else number.playOnReady = true;
    return;
  }
  playScoutReaction(group);
}

// サーバが用意した数値と反応を、PC のスピーカーで続けて鳴らす。鳴らし始めたら
// 画面側の状態は空にする (止めるときは scoutServerSpeaking で /speak/stop を送る)。
function playScoutSpeechOnServer(group) {
  group.playing = "server";
  scoutServerSpeaking = true;
  fetch("/speak/scout/play", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: group.serverId }),
  })
    .then((r) => {
      if (r.status === 501) {
        speakOnServer = false;
        scoutServerSpeaking = false;
        if (scoutSpeech === group && group.seq === scoutSpeechSeq && group.serverId) {
          group.serverId = null;
          group.playing = null;
          startScoutBrowserPrefetch(group, group.reading);
          playScoutSpeech();
        }
        return;
      }
      finishScoutSpeech(group);
    })
    .catch(() => finishScoutSpeech(group));   // 読み上げの失敗は表示に影響させない
}

// --- 画像対応 LLM による体格判定 (#24・段階2) --------------------------------
// 人のカウントアップ中 (3.6秒) に /physique へ問い合わせ、体格6分類が返ったら
// その分類で戦闘力を引き直す。失敗・時間切れ・カウントアップ完了後の遅延応答は
// 黙って捨て、段階1 (ラベルだけの分類) の値のまま確定させる。
let scoutVisionSeq = 0;
let scoutVisionReq = null; // { seq, ctrl, timer }

function stopScoutVision() {
  scoutVisionSeq++;
  if (scoutVisionReq) {
    clearTimeout(scoutVisionReq.timer);
    try { scoutVisionReq.ctrl.abort(); } catch {}
    scoutVisionReq = null;
  }
}

function applyScoutPhysique(reading, physiqueKey) {
  if (!physiqueKey || !Object.prototype.hasOwnProperty.call(PowerLevel.PHYSIQUE_PROB, physiqueKey)) {
    return;
  }
  // 段階1と同じ分類なら引き直さない (値と階層を保ち、無駄なジャンプを避ける)。
  if (physiqueKey === reading.physique) return;
  // ラベルが子ども・赤子と分かっているのに、画像の判定が大人の分類を返したら採らない。
  // 引き直すと大人の分布になり、階層が上がってしまう。
  const youngKeys = ["baby", "child"];
  if (youngKeys.includes(reading.physique) && !youngKeys.includes(physiqueKey)) return;
  const next = PowerLevel.drawHumanPower(physiqueKey);
  reading.power = next.power;
  reading.tier = next.tier;
  reading.unmeasurable = next.unmeasurable === true;
  reading.physique = next.physique;
  if (scoutAnim && scoutAnim.reading === reading) {
    scoutAnim.to = reading.unmeasurable ? SCOUT_MAX : reading.power;
    sTier.textContent = PowerLevel.TIER_NAMES[reading.tier];
  }
  // 値と階層が変わったので、数値と反応の先読みを新しい値でやり直す。
  prefetchScoutSpeech(reading);
}

function requestScoutPhysique(reading) {
  // 動物 (physique === null) は段階1の手書き表だけで決まるため問い合わせない。
  if (!reading || reading.physique === null) return;
  stopScoutVision();
  const seq = scoutVisionSeq;
  const ctrl = new AbortController();
  const timer = setTimeout(() => {
    try { ctrl.abort(); } catch {}
  }, SCOUT_VISION_TIMEOUT_MS);
  scoutVisionReq = { seq, ctrl, timer };
  fetch("/physique", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ box: scoutBoxOf(reading.box) }),
    signal: ctrl.signal,
  })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error("physique"))))
    .then((json) => {
      if (seq !== scoutVisionSeq) return;
      clearTimeout(timer);
      scoutVisionReq = null;
      if (scoutReading !== reading || reading.settled) return;
      if (json && typeof json.physique === "string") {
        reading.visionDone = true;
        applyScoutPhysique(reading, json.physique);
      }
    })
    .catch(() => {
      // 失敗・abort は黙って諦める (段階1の値のまま)。
      if (seq === scoutVisionSeq) {
        clearTimeout(timer);
        scoutVisionReq = null;
      }
    });
}

// 計測不能の故障表示を消す。属性は空文字を入れず、属性ごと削除する
// (data-scout と同じ扱い。消し忘れに気づきやすくする)。
function clearScoutFault() {
  delete stage.dataset.fault;
  scoutEl.classList.remove("fault");
}

// 振り切れたとき (#20)。上限まで駆け上がったあと、数秒だけノイズ・ひび割れ・
// 「計測不能」を出して通常表示へ戻す。停止経路 (選び替え・解除・見失い・モード
// 切替・調整入り) はすべて stopScoutCountUp() を通るので、そこで即座に消える。
function onScoutOverflow(reading) {
  stage.dataset.fault = "on";
  scoutEl.classList.add("fault");
  playScoutFaultNoise();
  // 停止時は scoutLater のタイマーごと取り消されるため、解除後に故障表示が
  // 遅れて復活することはない。
  scoutLater(clearScoutFault, SCOUT_FAULT_MS);
}

// --- カウントアップと表示のライフサイクル ------------------------------------
// 測定の値・表示・音をすべて捨てる。固定の解除・選択の切り替え・見失いで使う。
function clearScoutReading() {
  stopScoutCountUp();
  scoutReading = null;
}

// 表示と音を止める。値 (scoutReading) は呼び出し側が決める。
// settled はここでは立てない (選択変更・解除では確定扱いにしない)。
// 故障表示 (#20) もここで消す。呼び出し側は全停止経路 (選び替え・解除・見失い・
// モード切替・調整入り) がこの関数を通るため、消し忘れが起きない。
function stopScoutCountUp() {
  clearScoutFault();
  if (scoutAnim) {
    cancelAnimationFrame(scoutAnim.raf);
    scoutAnim = null;
  }
  stopScoutSound();
  // 測定値の読み上げも同じ停止経路で止める (選び替え・解除・見失い・モード切替・
  // 調整入りはすべてここを通る)。遅れて届く音声も seq で捨てる。
  stopScoutSpeech();
  stopScoutVision();
  scoutEl.classList.remove("on");
  scoutEl.classList.remove("above");
}

// 見失いから戻ったときなど、カウントアップも音もやり直さず最終値だけを出す。
function showSettledScout(reading) {
  stopScoutCountUp();
  reading.settled = true;
  sValue.textContent = reading.unmeasurable ? "計測不能" : String(reading.power);
  sTier.textContent = PowerLevel.TIER_NAMES[reading.tier];
  scoutEl.classList.add("on");
  renderScoutReadout();
}

// 枠の下中央 (枠の下端が画面の約72%より下なら枠の上) へ読み取り値を置く。
// 毎フレーム位置だけを更新し、textContent には触らない (数値はカウントアップ側)。
function renderScoutReadout() {
  if (!scoutReading || !scoutEl.classList.contains("on")) return;
  const r = viewRect();
  const box = scoutReading.box;
  const W = stage.clientWidth;
  // 画面端で欠けないよう、中心を左右 80px の内側に収める。
  const x = Math.min(Math.max(r.x + (box.x + box.w / 2) * r.w, 80), W - 80);
  const below = r.y + (box.y + box.h) * r.h;
  const above = below > stage.clientHeight * 0.72;
  const y = above ? r.y + box.y * r.h - 8 : below + 8;
  scoutEl.classList.toggle("above", above);
  scoutEl.style.left = x + "px";
  scoutEl.style.top = y + "px";
}

function scoutCountFrame(now) {
  const a = scoutAnim;
  if (!a) return;
  const t = Math.min(1, Math.max(0, (now - a.start) / a.duration));
  // 速く上がって最後に緩む。t=0 で 0、t=1 で to になる単調増加。
  const eased = 1 - Math.pow(1 - t, 3);
  sValue.textContent = String(Math.round(a.to * eased));
  if (t < 1) {
    a.raf = requestAnimationFrame(scoutCountFrame);
    return;
  }
  finishScoutCountUp(a);
}

function finishScoutCountUp(a) {
  scoutAnim = null;
  a.raf = 0;
  // クリック音だけを止める。これから鳴らす確定音のタイマーは消さない。
  stopScoutTick();
  const reading = a.reading;
  // 確定後に届く体格判定は採用しない。
  stopScoutVision();
  reading.settled = true;
  sValue.textContent = reading.unmeasurable ? "計測不能" : String(reading.power);
  playScoutSettleSound(reading);
  if (reading.unmeasurable) onScoutOverflow(reading);
  // 数値が確定してから読み上げる。計測不能は数値が無いので反応の台詞だけを、
  // 故障音と同時に鳴らす (#23)。
  playScoutSpeech();
}

// 固定した対象の値を 0 から駆け上げる。前の表示・rAF・音は最初にすべて止める。
function startScoutCountUp(reading) {
  stopScoutCountUp();
  // カウントアップの間に合成を終わらせる狙いで、先に音声を取りに行く。
  // 数値と階層ごとの反応を並行して頼む (計測不能は反応だけ。人の段階2で分類が
  // 変わったら新しい値で先読みをやり直す)。
  prefetchScoutSpeech(reading);
  reading.settled = false;
  reading.lost = false;
  const duration = reading.physique !== null ? SCOUT_VISION_MS : SCOUT_COUNT_MS;
  const to = reading.unmeasurable ? SCOUT_MAX : reading.power;
  scoutAnim = {
    start: performance.now(),
    duration,
    to,
    reading,
    raf: 0,
  };
  sValue.textContent = "0";
  sTier.textContent = PowerLevel.TIER_NAMES[reading.tier];
  scoutEl.classList.add("on");
  renderScoutReadout();
  scoutAnim.raf = requestAnimationFrame(scoutCountFrame);
  startScoutTick();
  // 体格判定の結果をすでに受け取っていれば、やり直しでは再度問い合わせない。
  if (reading.physique !== null && !reading.visionDone) requestScoutPhysique(reading);
}

// target は visibleBoxes が返した「今表示している1件」。
// 測るのは Enter で固定した対象だけで、照準で狙っただけ・矢印で選んだだけでは
// 値も音も出さない (固定時の抽選と開始は lockOn が行う)。
// 見失い中は表示と音だけ止め、猶予内に戻ったら最終値を出し直す
// (理由: docs/adr/0028-readout-holds-the-target.md)。
function updateScoutReading(target) {
  if (mode !== MODE_SCOUT) return;
  // 固定していない (照準・選択中)。前の測定が残っていれば止めて値も捨てる。
  if (!(sel && selLocked)) {
    if (scoutReading || scoutAnim || scoutSpeech) clearScoutReading();
    return;
  }
  if (!target) {
    // 固定中の対象が描画から消えた (通常は visibleBoxes の猶予切れで clearSel 済み)。
    if (scoutReading) clearScoutReading();
    return;
  }
  if (target._state === "lost") {
    // 値は保つが、戻るまで画面には出さない。途中で見失っても、戻ったときは
    // 最終値から出す (カウントアップも音もやり直さない)。
    if (scoutReading && isSameScoutTarget(scoutReading, target)) {
      scoutReading.box = scoutBoxOf(target);
      // カウントアップの途中だった場合は settled を立てない。戻ったときに
      // 最初からやり直し、読み上げと体格判定を失わないようにする。
      if (scoutAnim && scoutAnim.reading === scoutReading) {
        scoutReading.lost = true;
      } else {
        scoutReading.lost = true;
        scoutReading.settled = true;
      }
    } else {
      scoutReading = null;
    }
    stopScoutCountUp();
    return;
  }
  if (scoutReading && isSameScoutTarget(scoutReading, target)) {
    // 同じ対象を追従している間は、最初に引いた値を保つ。枠だけ今の位置へ合わせる。
    scoutReading.box = scoutBoxOf(target);
    if (scoutReading.lost) {
      // 猶予内に戻った。最終値を即座に出し直す (カウントアップも音もやり直さない)。
      scoutReading.lost = false;
      if (scoutReading.settled) showSettledScout(scoutReading);
      else startScoutCountUp(scoutReading); // 途中で見失っていた: 値は保ち、最初から駆け上げ直す
    }
    return;
  }
  // 固定中の対象に値が無い場合の保険 (通常は lockOn が固定時に引いて開始している)。
  // 別の対象へ変わっていたら引き直し、頭からカウントアップする。
  const next = drawScoutReading(target);
  scoutReading = next;
  if (!next) {
    // 測定対象外 (visibleBoxes が絞っているので通常は起きない)。
    stopScoutCountUp();
    return;
  }
  next.lost = false;
  startScoutCountUp(next);
}

// 枠の要素は作り直さず使い回す (理由: docs/adr/0014-box-theme-and-dom-reuse.md)
// 子要素は [label, d1, d2] の順で固定し、余った枠は display:none で隠す。
// 使い回すのは「n番目の枠」であって物体ではないため、広域鑑定では同じスロットが
// 別の物体を指すことがある(表示自体はどちらでも壊れない)。
const boxPool = [];
function boxAt(i) {
  if (boxPool[i]) return boxPool[i];
  const box = document.createElement("div");
  const label = document.createElement("div");
  label.className = "label";
  box.appendChild(label);
  const d1 = document.createElement("div");
  d1.className = "d1";
  box.appendChild(d1);
  const d2 = document.createElement("div");
  d2.className = "d2";
  box.appendChild(d2);
  overlay.appendChild(box);
  boxPool[i] = box;
  return box;
}

function render(payload) {
  lastPayload = payload;
  const r = viewRect();
  const boxes = visibleBoxes(payload.detections, r);
  // 戦闘力測定では、固定中の対象だけを測る (照準・選択中は値を持たない)。
  // 追従中は updateScoutReading が前回の値を持ち越す。他のモードでは値を持たない
  // (理由: docs/adr/0052-power-level-scouter-mode.md)。調整中も mode は scout の
  // ままなので、ここで止めて測定の表示と音を再開させない (#19)。
  updateScoutReading(mode === MODE_SCOUT && !calibMode ? boxes[0] || null : null);
  // 照準は単体鑑定と戦闘力測定でだけ意味を持つ(広域鑑定は中心で絞り込まない)。
  // 円盤や説明ウィンドウが中央にある間は重なるので消す。
  reticle.style.display = canSelectTarget() && !wheelOpen && !explainOpen ? "block" : "none";
  // 対象を選んでいる間、照準はもう対象を決めていないので薄くする
  // (理由: docs/adr/0020-arrow-target-navigation.md)
  reticle.classList.toggle("dim", !!sel);
  for (let i = 0; i < boxes.length; i++) {
    const d = boxes[i];
    const box = boxAt(i);
    box.className = d._state ? `box ${d._state}` : "box";
    box.style.display = "block";
    box.style.left = (r.x + d.x * r.w) + "px";
    box.style.top = (r.y + d.y * r.h) + "px";
    box.style.width = (d.w * r.w) + "px";
    box.style.height = (d.h * r.h) + "px";
    // 日本語表示名(label_ja)を優先。無ければ英語ラベル。
    const name = d.label_ja || d.label;
    const mark = d._state === "locked" ? " [固定]"
      : d._state === "picked" ? " [選択]"
      : d._state === "lost" ? " [見失い]" : "";
    box.children[0].textContent = `${name} ${(d.confidence * 100) | 0}%${mark}`;
  }
  for (let i = boxes.length; i < boxPool.length; i++) {
    boxPool[i].style.display = "none";
  }
  // --- 鑑定盤 ---
  // 状態は「今どう見ているか」を1語で出す (理由: docs/adr/0010-client-side-display-policy.md)
  pState.textContent = calibMode ? "調整中"
    : mode === MODE_MULTI ? "広域走査"
    : !sel ? "走査中"
    : selLostAt ? "見失い"
    : selLocked ? "固定" : "選択中";
  pModeName.textContent = MODE_LABEL[mode];
  // 調整モードの案内窓。左上の盤(#panel)ではなく中央の窓へ出す
  calibGuide.classList.toggle("on", calibMode);
  // カメラ切断検知中は動画の上に再接続中表示を重ねる。サーバは切断中、
  // 黒地に「再接続中」と焼いたプレースホルダー映像と一緒に camera_status を
  // "reconnecting" で配信する (理由: docs/adr/0035-camera-auto-reconnect.md)
  reconnect.classList.toggle("on", payload.camera_status === "reconnecting");
  const msg = Date.now() < toastUntil ? toastText : "";
  pMsg.textContent = msg;
  pMsg.style.display = msg ? "block" : "none";
  // モードが変わればカーソルと「現在」の印もずれるので、盤も描き直す。
  renderWheel();
  // 読み取り値は枠に追従させる。カウントアップ中も毎フレームここで位置だけ直す。
  renderScoutReadout();

  // --- デバッグ行 ---
  const v = payload.view;
  const calibText = v
    ? ` | zoom ${v.zoom.toFixed(2)} off(${signed(v.offset_x)},${signed(v.offset_y)})`
    : "";
  // [DEBUG] 意匠決定後はこの1行と themePart の連結を削除する。
  const themePart = DEBUG_THEME_KEYS
    ? ` | 意匠 ${THEMES[themeIndex].name}(1-${THEMES.length}で切替)` : "";
  const hint = calibMode
    ? ` | 調整中: ←↑↓→:位置  +/-:ズーム  f/v:文字サイズ  0:リセット  s:保存  m:モード  c/Esc:終了`
    : canSelectTarget()
    ? ` | m:モード  ←↑↓→:対象選択  Enter:${mode === MODE_SCOUT ? "固定して測定" : "固定"}  Esc:解除  c:調整  'd':映像`
    : ` | m:モード  c:調整  'd':映像`;
  // 表示は絞っても objects は検出総数を出す(絞り込みで見えていない数が分かる)。
  hud.textContent =
    `fps ${payload.fps} | objects ${payload.detections.length}` +
    `${calibText}${themePart}${hint}`;
}

// --- 音声コマンド -------------------------------------------------------------
// サーバ (backend/voice.py) がマイクで聞き取った言葉を /voice で受け取り、キーと同じ
// 操作をする。何を受け付けるかは今の状態 (円盤・鑑定ウィンドウ・鑑定法) で決まるので、
// その判断はこのページで行う (理由: docs/adr/0045-voice-commands.md)。
const pWave = document.getElementById("p-wave");
const pVnote = document.getElementById("p-vnote");
const endedScreen = document.getElementById("ended");
const waveCtx = pWave.getContext("2d");
// 「聞き取り中」以外のときに、波形の右へ出す短い文字。
const VOICE_NOTE = {
  off: "無効", loading: "準備中", nomic: "マイク無し", nomodel: "モデル未取得",
  denied: "マイク許可なし", elsewhere: "別のタブで使用中", disconnected: "未接続",
};
const WAVE_W = 132, WAVE_H = 24;   // #p-wave の CSS の大きさ
const WAVE_SPIKES = 9;             // 中央で振れる頂点の数
const WAVE_FLASH_MS = 450;         // 聞き取って受け付けたときに光る長さ
let voiceWs = null;
let voiceState = "disconnected";
let voiceLevel = 0;      // サーバから届いた最新の音量 (0〜1)
let waveLevel = 0;       // 描画用に平滑化した音量
let waveFlashAt = -1e9;

// 声で操作する。受け付けたら true (波形を光らせる)。何もしない場面では黙って捨てる。
function onVoiceCommand(cmd, word) {
  if (ended) return false;
  voicePrefix = `≫ ${word} ── `;
  try {
    return runVoiceCommand(cmd);
  } finally {
    voicePrefix = "";
  }
}

function runVoiceCommand(cmd) {
  // 「終了」だけはどの場面でも効く。
  if (cmd === "quit") {
    endApp();
    return true;
  }
  // 鑑定ウィンドウが開いている間は「とじる」「解除」だけ。キーで Enter/Esc しか効かない
  // のとそろえる。読み上げの声をマイクが拾っても (鑑定文には「鑑定」がよく出る)、
  // ここで止まるので誤動作しない。「解除」はウィンドウごと固定を外す
  // (理由: docs/adr/0050-voice-release-command.md)。
  if (explainOpen) {
    if (cmd === "release") return voiceRelease();
    if (cmd !== "close") return false;
    closeExplain();
    toast("鑑定ウィンドウを閉じました");
    return true;
  }
  // 円盤が開いている間は鑑定法を決めるか閉じるだけ。「いち」「に」はここでしか効かない
  // ので、普段の会話で勝手にモードが変わることはない。
  if (wheelOpen) {
    if (cmd === "single" || cmd === "multi") {
      closeWheel();
      selectMode(cmd === "single" ? MODE_SINGLE : MODE_MULTI);
      return true;
    }
    if (cmd === "close") {
      closeWheel();
      toast("モードの選択を閉じました");
      return true;
    }
    return false;
  }
  if (cmd === "mode") {
    openWheel(WHEEL_VOICE_MS);
    toast("モードを選んでください");
    return true;
  }
  if (cmd === "appraise") return voiceAppraise();
  if (cmd === "release") return voiceRelease();
  return false;
}

// 「解除」。Esc と同じく、固定 (矢印で選んだだけなら選択) を外して照準に戻る。
// 固定が外れると鑑定ウィンドウも閉じる (clearSel)。
function voiceRelease() {
  if (calibMode) return false;
  if (!sel) {
    toast("固定していません");
    return true;
  }
  onEscape();
  return true;
}

// 「鑑定」。Enter と違い、固定中に言っても解除にはせず、照準が今狙っている対象へ
// 固定を移して鑑定し直す。声だけで「鑑定 → とじる → 次を見る → 鑑定」と続けるため。
function voiceAppraise() {
  if (calibMode) return false;
  if (mode !== MODE_SINGLE) {
    toast("鑑定は単体鑑定のみ (「モード変更」→「いち」)");
    return true;
  }
  if (sel && selLocked) {
    const target = lastPayload ? gazeTarget(lastPayload.detections, viewRect()) : null;
    if (!target) {
      toast("照準の先に対象がありません");
      return true;
    }
    clearSel();
    lockOn(target);
    return true;
  }
  lockOn(sel || currentTarget);
  return true;
}

// 「終了」。サーバを止め、画面は終了の表示で塞ぐ。タブはページの側から閉じられない。
function endApp() {
  ended = true;
  closeWheel();
  if (explainOpen) closeExplain();
  stopSpeak();
  endedScreen.classList.add("on");
  video.removeAttribute("src");   // 映像の配信を切る (止まる前にこちらから閉じる)
  if (voiceWs) voiceWs.close();
  fetch("/shutdown", { method: "POST" }).catch(() => {});
}

function connectVoice() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/voice`);
  voiceWs = ws;
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    voiceState = m.state;
    voiceLevel = m.level || 0;
    if (m.cmd && onVoiceCommand(m.cmd, m.word)) waveFlashAt = performance.now();
  };
  ws.onclose = () => {
    voiceState = "disconnected";
    voiceLevel = 0;
    if (!ended) setTimeout(connectVoice, 1000);
  };
}

// 波形。両端は平らなまま、中央の頂点だけが音の大きさで上下に交互に振れる。
// 角は丸めない (デジタルっぽいギザギザ)。見本ページで合意した形。
const waveDpr = Math.max(1, window.devicePixelRatio || 1);
pWave.width = Math.round(WAVE_W * waveDpr);
pWave.height = Math.round(WAVE_H * waveDpr);
waveCtx.setTransform(waveDpr, 0, 0, waveDpr, 0, 0);
let vnoteText = null;

function drawWave() {
  const listening = voiceState === "listening" && !ended;
  // 立ち上がりは速く、減衰はゆっくり。届く音量そのままだと細かく震えすぎる。
  const target = listening ? voiceLevel : 0;
  waveLevel += (target - waveLevel) * (target > waveLevel ? 0.6 : 0.18);

  const note = !listening ? (VOICE_NOTE[voiceState] || "")
    : explainOpen ? "とじる / 解除 / 終了" : "";
  if (note !== vnoteText) { pVnote.textContent = note; vnoteText = note; }

  const w = WAVE_W, h = WAVE_H, mid = h / 2;
  const ctx = waveCtx;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = getComputedStyle(pWave).color;   // 盤と同じ意匠の色 (--c)
  ctx.lineJoin = "miter";
  ctx.miterLimit = 10;
  ctx.lineWidth = 1.4;
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  if (!listening) {
    // 聞いていない: 平らな破線
    ctx.globalAlpha = 0.55;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(w, mid); ctx.stroke();
    return;
  }
  // 鑑定ウィンドウ中は受け付けが「とじる」「終了」だけなので薄くする
  if (explainOpen) ctx.globalAlpha = 0.35;
  const since = performance.now() - waveFlashAt;
  if (since < WAVE_FLASH_MS) {
    const f = 1 - since / WAVE_FLASH_MS;
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = 10 * f;
    ctx.lineWidth = 1.4 + 1.2 * f;
    ctx.globalAlpha = Math.max(ctx.globalAlpha, 0.7 + 0.3 * f);
  }
  const x0 = w * 0.30, x1 = w * 0.70, amp = mid - 1.5;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(x0, mid);
  for (let i = 0; i < WAVE_SPIKES; i++) {
    const p = (i + 0.5) / WAVE_SPIKES;
    const env = Math.pow(Math.sin(Math.PI * p), 0.8);   // 中央ほど大きく振れる
    const a = (waveLevel * env * (0.45 + 0.55 * Math.random()) + 0.04 * Math.random()) * amp;
    ctx.lineTo(x0 + (x1 - x0) * p, mid + (i % 2 ? a : -a));
  }
  ctx.lineTo(x1, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();
}
// サーバから音量が届く頻度 (backend/voice.py の LEVEL_HZ) と同じ 30 回/秒で描く
setInterval(drawWave, 33);
connectVoice();

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onmessage = (ev) => render(JSON.parse(ev.data));
  ws.onclose = () => {
    if (ended) return;   // 止めたのはこちら。つなぎ直さない
    hud.textContent = "disconnected — retrying…";
    setTimeout(connect, 1000);
  };
}
connect();
