# macOS で使う

macOS では、次の 2 つの方法があります。

- **(0) `XRAnalyze.command` をダブルクリックで起動する**: いちばん手軽。Python の準備は要りません
- (A) venv を自分で作って起動する (開発用。[README](../README.md) の「インストール方法」)

**Apple シリコン (M1 以降) の Mac だけに対応しています。** Intel の Mac では、検出に使う
torch が新しい版 (Python 3.13 用) を出していないため動きません
([ADR-0046](adr/0046-mac-launcher.md))。macOS の版は問いません。macOS 14 以前では、
OpenCV と torch に少し古い版 (その macOS 向けにビルド済みのもの) が入ります。

## 0. `XRAnalyze.command` で起動する

1. リポジトリを取ってくる。どちらでも構いません
   - `git clone` する (develop ブランチ)
   - GitHub の develop ブランチの **Code → Download ZIP** で ZIP を落とし、Finder で展開する
2. フォルダの中の **`XRAnalyze.command`** をダブルクリックする。ターミナルが開きます
3. **初回だけ** Python 3.13 と依存一式を自動で取得します。ダウンロードは約 300MB、
   展開後のディスク使用量は約 1GB です。回線によって数分かかります
4. 準備ができるとブラウザで起動画面が開きます。カメラと検出モデルを選んで
   「この設定で開始」を押してください

2 回目からは取得済みのものを使ってすぐ起動します。`git pull` や ZIP の展開し直しで
新しい版にしても、依存の一覧 (`backend/requirements.txt`) が変わっていなければ取り直しません。
変わっていれば、その分だけ入れ直してから起動します。

### 初回だけ出る確認

- **開けないという確認が出る (ZIP から展開した場合)**:
  インターネットから落としたファイルに macOS が出す確認です (Gatekeeper)。
  macOS 14 以前は「開発元を確認できないため開けません」、macOS 15 以降は
  「“XRAnalyze.command”は開いていません」「Apple は…検証できませんでした」と出ます。
  **「ゴミ箱に入れる」は押さないでください。**
  - macOS 14 (Sonoma) 以前: `XRAnalyze.command` を**右クリック → 開く**を選び、出てきた確認で「開く」
  - macOS 15 (Sequoia) 以降: 確認を「完了」で閉じたあと、**システム設定 →
    プライバシーとセキュリティ**の下にある「このまま開く」を押す
  - まとめて外すなら、ターミナルで `xattr -dr com.apple.quarantine <展開したフォルダ>`
  - `git clone` で取ってきた場合は出ません
- **「“ターミナル”から“ダウンロード”フォルダ内のファイルにアクセスしようとしています」と出る**:
  ダウンロード・デスクトップ・書類のフォルダに展開した場合に出ます。「許可」を押してください。
  拒否すると「Operation not permitted」で起動できません
- **カメラ・マイクの使用の許可**: 初回にターミナル (Terminal / iTerm など、起動に使ったアプリ)
  がカメラとマイクの使用の許可を求めます。「許可」を押してください。後から変えるときは
  **システム設定 → プライバシーとセキュリティ → カメラ / マイク**
  - **カメラを許可した直後は、起動画面にカメラが出ないことがあります。** 許可を求めている
    間にカメラを調べ終わってしまうためです。許可したら、起動画面の「再読み込み」を押してください
  - 許可した後も音声の波形が動かないときは、ターミナルを閉じて `XRAnalyze.command` を
    起動し直してください
  - **マイクを一度でも拒否していると、確認はもう出ません。** macOS はエラーにせず無音を
    渡すだけなので、そのままでは音声コマンドが黙って効きません。この状態だと、起動時の
    ターミナルに `[check] マイクの使用が許可されていません。` と出て、鑑定盤の「音声」の行に
    「マイク許可なし」と出ます。**システム設定 → プライバシーとセキュリティ → マイク** で
    「ターミナル」をオンにして、`XRAnalyze.command` を起動し直してください
    ([ADR-0048](adr/0048-mic-permission.md))
- **ダブルクリックしてもテキストエディタで開く / 「アクセス権がない」と出る**:
  実行の印が外れています。ターミナルで次を一度実行してください
  ```bash
  chmod +x XRAnalyze.command
  ```
  または `bash XRAnalyze.command` で直接起動しても同じです

### Ollama と VOICEVOX

鑑定文の生成 (Ollama) と読み上げ (VOICEVOX) は別のアプリです。`XRAnalyze.command` は
これらを**起動しません**。起動していないときは、ターミナルに次のように出ます。

```
[check] Ollama が起動していません。Ollama を起動してください。
        起動していないと、鑑定ウィンドウに鑑定文が出ません (http://localhost:11434)
[check] VOICEVOX が起動していません。VOICEVOX を起動してください。
        起動していないと、鑑定文が読み上げられません (http://localhost:50021)
        アプリはこのまま起動します。後から起動すれば、その時点から使えます。
```

出ても XR Analyze はそのまま起動します。検出と音声コマンドは動き、鑑定文と読み上げが
出ないだけです。後から Ollama・VOICEVOX を起動すれば、その時点から使えます。
インストールとモデルの取得は [voice.md](voice.md) を参照してください。

- 接続先を変えている場合は、環境変数 `OLLAMA_URL` / `VOICEVOX_URL` の値で確かめます
- `TTS_BACKEND=say` (macOS 同梱の声) か `off` にしていれば、VOICEVOX の確認はしません

### 終了

マイクに向かって「終了」と言うか ([voice-recognizer.md](voice-recognizer.md))、
ターミナルで `Ctrl+C` を押します。ターミナルの窓は閉じて構いません。

### 置き場所

| もの | 場所 |
|---|---|
| Python・依存・uv (取得したもの) | `~/Library/Application Support/XRAnalyze/` |
| 調整値・鑑定文と音声のキャッシュ・検出モデル・音声認識のモデル・ログ (`XRAnalyze.log`) | リポジトリ (ZIP を展開した) フォルダ |

- おかしくなったときは `~/Library/Application Support/XRAnalyze/` を消してから
  `XRAnalyze.command` を実行すると、最初からやり直します
- 起動時の設定 (環境変数) を付けたいときは、ターミナルで
  `CAM_NAME=... ./XRAnalyze.command` のように実行します。`./XRAnalyze.command --no-select`
  のように引数も渡せます
- 仕組みと決めたことは [ADR-0046](adr/0046-mac-launcher.md)
  (Windows の `XRAnalyze.bat` は [ADR-0044](adr/0044-zip-bootstrap-launcher.md))
