# 固定した物体の AI 説明 (ローカルLLM) と読み上げ

単体鑑定で対象を固定したときに表示される鑑定文の生成 (Ollama) と、
読み上げ (VOICEVOX / macOS `say`) のセットアップ・仕様をまとめる。

## 固定した物体の AI 説明 (ローカルLLM)

単体鑑定で `Enter` により鑑定を**固定**すると、画面中央に**説明ウィンドウ**が開き、
対象の**鑑定文**が日本語で表示されます。鑑定文はローカルLLM (Ollama。Apple Silicon
では MLX 版 `gemma4:e4b-mlx`、その他は `gemma4:e4b`) が検出ラベルから 2〜3 文で
生成します (モデル・人物像の選定経緯:
[ADR-0024](adr/0024-llm-object-explanation.md) / 速度改善:
[ADR-0036](adr/0036-llm-generation-latency.md))。

異世界アニメの「鑑定」がモチーフのため、鑑定文は**異世界の無口な職人鑑定士**の
口調になります。傘や剣など昔から存在する道具は素直に鑑定されますが、PC や携帯など
この世界に存在しない科学技術の産物は「古代文明の遺物」「謎の物体」として、
正体を直接明かされないまま観察と推測だけで語られます。

- 初回は生成に数秒かかります(ウィンドウには「鑑定中…」と出ます)。以後、
  同じラベルはキャッシュから即座に表示されます。モデルは30分メモリに残るため
  (keep_alive)、使い続けている間の生成は実測約2秒です。30分以上放置した後の
  1回目だけ、モデルのロードで5〜19秒余分にかかります
  ([ADR-0036](adr/0036-llm-generation-latency.md))。
- ウィンドウが出ている間は `Enter` / `Esc` が「ウィンドウを閉じる」に専任になり、
  固定や選択は解除されません。ウィンドウを閉じても固定は続きます。
- 対象を見失うなどして固定が外れると、ウィンドウも一緒に閉じます。
- Ollama が起動していないと失敗メッセージが出ます。固定自体は継続します。

セットアップ (事前に一度だけ):

```bash
brew install --cask ollama      # Ollama のインストール (Mac)
ollama pull gemma4:e4b-mlx      # 鑑定文を生成するモデル (Apple Silicon の既定)
ollama serve                    # 起動 (http://localhost:11434)
```

Intel Mac や Windows など MLX が動かない環境では `ollama pull gemma4:e4b` を
使ってください。既定モデルは環境に応じて自動で切り替わります。

`OLLAMA_URL` / `OLLAMA_MODEL` / `OLLAMA_KEEP_ALIVE` / `EXPLAIN_TIMEOUT_SEC` /
`EXPLAIN_CACHE_PATH` の環境変数で上書きできます(configuration.md「設定
(環境変数で上書き)」参照)。鑑定文は検出ラベルのみから生成する
ため、画角に見えている個体の特徴(色・状態など)は含まれません。

(任意) 検出語彙の鑑定文をあらかじめまとめて生成しておくと、初めて見るラベル
以外は待ち時間なしで表示されます([ADR-0038](adr/0038-explain-persistent-cache.md))。
対象は「サーバと同じ設定(`MODEL` / `CLASSES` / `VOCAB`)で実際に配信される
ラベル」なので、**サーバを起動するときと同じ環境変数を付けて**実行してください。
Ollama を起動した状態で、1件あたり 2〜6秒(機械の状態で振れます)かかります。

```bash
MODEL=yoloe-11l-seg-pf.pt python3 -m backend.precompute_explain   # YOLOE-pf なら 1054 語
python3 -m backend.precompute_explain --labels my_labels.txt       # 1行1ラベルで対象を指定
```

同梱の `explain_cache.json` には YOLOE-pf(`VOCAB=auto`)の 1054 語に加え、COCO 80 と
LVIS の見出し語で生成した分も入っています(実行時に出ないラベルが混じっていても
害はありません)。

鑑定文は表示と同時に音声でも読み上げられます。既定はキャラクター性のある声を
出せる **VOICEVOX ENGINE** です(声の選定経緯は
[ADR-0025](adr/0025-inspector-voice-readout.md) /
[ADR-0026](adr/0026-voicevox-character-voice.md) を参照)。

セットアップ (事前に一度だけ):

- [公式サイト](https://voicevox.hiroshiba.jp/) からアプリ版 VOICEVOX を入れて
  起動するか、ENGINE 単体([voicevox_engine](https://github.com/VOICEVOX/voicevox_engine))
  を起動してください。既定の接続先は `http://localhost:50021` です。
- **クレジット表記が必須です。** 既定の話者「青山龍星」の利用規約は、個人が
  生成した音声について「`VOICEVOX:青山龍星` とクレジットを記載すれば、商用・
  非商用で利用可能」と定めています(企業が携わる形で利用する場合は権利元への
  事前確認が必要)。本アプリを公開・配布する際は必ず記載してください。
  規約は話者ごとに異なります。`VOICEVOX_SPEAKER` を変えたときは、ENGINE 起動中に
  `GET /speaker_info?speaker_uuid=...` を叩くか公式サイトで、その話者の規約を
  確認してください。

`TTS_BACKEND` / `VOICEVOX_URL` / `VOICEVOX_SPEAKER` / `VOICEVOX_SPEED` /
`VOICEVOX_PITCH` / `VOICEVOX_INTONATION` の環境変数で上書きできます(configuration.md「設定 (環境変数で上書き)」参照)。`TTS_BACKEND=say` にすれば、従来どおり
macOS 同梱の `say` コマンドで読み上げることもできます(`TTS_VOICE` /
`TTS_RATE` で調整。ターミナルで `say -v '?'` を実行すると導入済みの声を
一覧できます)。

画面をこの PC で開いているときは、読み上げはサーバが PC のスピーカーで鳴らします
(macOS は `afplay`、Windows は `winsound`)。ブラウザの自動再生の制限を受けないので、
声だけで鑑定しても鳴ります ([ADR-0051](adr/0051-server-side-speech-playback.md))。

別の機器から画面を開いたときは、その機器のブラウザで鳴らします。この場合はブラウザの
自動再生の制限を受け、画面を一度も操作していないと鳴りません。止められると
「読み上げがブラウザに止められました」と出るので、画面を1回クリックしてください。
以後はそのページを開いている間、声だけでも鳴ります
([ADR-0049](adr/0049-speech-autoplay-unlock.md))。

### 読み上げ音声の事前合成

合成した音声は `SPEAK_CACHE_DIR`(既定 `speak_cache/`)にディスク永続化され、
サーバを再起動しても再利用されます([ADR-0039](adr/0039-speak-persistent-cache.md))。
初回の合成待ち(1件5〜10秒)を無くしたい場合は、事前にまとめて合成しておけます。

```bash
MODEL=yoloe-11l-seg-pf.pt python3 -m backend.precompute_speak   # 設定中のモデルが出す全ラベル
python3 -m backend.precompute_speak --labels labels.txt          # 対象ラベルを指定(1行1ラベル)
python3 -m backend.precompute_speak --all                        # explain_cache.json の全件
python3 -m backend.precompute_speak --scout                      # 測定モードの反応の台詞
python3 -m backend.precompute_speak --force                      # 既存のキャッシュも作り直す
```

`--scout` は `frontend/power.js` の `SCOUT_REACTIONS` を node で読み、階層ごとの
台詞をすべて合成します。台詞を増やしたときも、本文を直したときも、このコマンドが
既存ファイルを上書きで作り直します (`scout-react-*` はファイル名に本文が入らない
ため)。反映にはサーバの再起動が必要です。

実際に使っている15件は、階層ごとの抑揚を変えて音量を揃える
`tools/gen_scout_voices.py` で生成しています。`--scout` は抑揚を付けない予備の
経路で、同じ15ファイルを上書きする点に注意してください。

対象の既定は `precompute_explain` と同じ「設定中のモデルが実際に出すラベル」です。

1件の合成は 5〜10秒、1件あたり 0.7MB ほどです(実測: 平均 719KB、音声長 15秒。
YOLOE-pf の 1054 語で約 0.75GB)。
鑑定文の事前生成(Ollama)と同時に走らせると合成が 20〜40秒まで伸び、既定の
`TTS_TIMEOUT_SEC`(20秒)を超えて中断することがあります。その場合は
`TTS_TIMEOUT_SEC=120 python3 -m backend.precompute_speak` のように伸ばして
再実行してください(合成済みの分はスキップされ、続きから進みます)。

`explain_cache.json`(鑑定文の `{label: text}` JSON)が無い場合は、先にそちらの
生成が必要である旨のメッセージを出して終了します。実行前に VOICEVOX ENGINE の
起動が必要です(未起動だと接続エラーで中断します)。
