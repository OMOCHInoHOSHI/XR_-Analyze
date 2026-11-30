# macOS で使う

macOS では、次の 2 つの方法があります。

- **(0) `XRAnalyze.command` をダブルクリックで起動する**: いちばん手軽。Python の準備は要りません
- (A) venv を自分で作って起動する (開発用。[README](../README.md) の「インストール方法」)

**Apple シリコン (M1 以降) の Mac だけに対応しています。** Intel の Mac では、検出に使う
torch が新しい版 (Python 3.13 用) を出していないため動きません
([ADR-0046](adr/0046-mac-launcher.md))。

## 0. `XRAnalyze.command` で起動する

1. リポジトリを取ってくる。どちらでも構いません
   - `git clone` する (develop ブランチ)
   - GitHub の develop ブランチの **Code → Download ZIP** で ZIP を落とし、Finder で展開する
2. フォルダの中の **`XRAnalyze.command`** をダブルクリックする。ターミナルが開きます
3. **初回だけ** Python 3.13 と依存一式 (約 1GB) を自動で取得します。回線によって
   3〜10 分ほどかかります
4. 準備ができるとブラウザで起動画面が開きます。カメラと検出モデルを選んで
   「この設定で開始」を押してください

2 回目からは取得済みのものを使ってすぐ起動します。`git pull` や ZIP の展開し直しで
新しい版にしても、依存の一覧 (`backend/requirements.txt`) が変わっていなければ取り直しません。
変わっていれば、その分だけ入れ直してから起動します。

### 初回だけ出る確認

- **「開発元を確認できないため開けません」と出る (ZIP から展開した場合)**:
  インターネットから落としたファイルに macOS が出す確認です (Gatekeeper)。
  - macOS 14 (Sonoma) 以前: `XRAnalyze.command` を**右クリック → 開く**を選び、出てきた確認で「開く」
  - macOS 15 (Sequoia) 以降: 一度ダブルクリックして閉じたあと、**システム設定 →
    プライバシーとセキュリティ**の下にある「このまま開く」を押す
  - まとめて外すなら、ターミナルで `xattr -dr com.apple.quarantine <展開したフォルダ>`
  - `git clone` で取ってきた場合は出ません
- **カメラ・マイクの使用の許可**: 初回にターミナル (Terminal / iTerm など、起動に使ったアプリ)
  がカメラとマイクの使用の許可を求めます。「許可」を押してください。許可しないと、
  起動画面にカメラが出ない・音声の波形が動かない、になります。後から変えるときは
  **システム設定 → プライバシーとセキュリティ → カメラ / マイク**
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
