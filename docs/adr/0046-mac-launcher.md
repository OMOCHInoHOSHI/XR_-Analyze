# ADR-0046: macOS は XRAnalyze.command のダブルクリックで起動し、依存は初回に取得する

- ステータス: 承認済み
- 記録日: 2026-11-30
- 関連: [ADR-0044](0044-zip-bootstrap-launcher.md), [ADR-0045](0045-voice-commands.md), [ADR-0024](0024-llm-object-explanation.md), [ADR-0026](0026-voicevox-character-voice.md)

## 文脈

Windows では `XRAnalyze.bat` をダブルクリックすれば、Python の準備なしに起動できる
([ADR-0044](0044-zip-bootstrap-launcher.md))。macOS では README の手順どおりに
venv を作り、`pip install` し、`python3 -m backend.server` を打つ必要があった。
macOS でも同じくらい簡単に起動したい。

前提と制約:

- 依存は Windows と同じ `backend/requirements.txt`。torch は PyPI の通常版で
  Apple シリコンの GPU (MPS) を使える。
- **Intel Mac 向けの torch は 2.2 系で止まっていて、Python 3.13 用が無い。**
  macOS x86_64 / Python 3.13 で依存一式を解決すると、torch が見つからず解決できない
  (2026-11-30、`uv pip compile --python-platform x86_64-apple-darwin` で確認)。
  Apple シリコン (aarch64) では torch・vosk 0.3.44・sounddevice・pyobjc を含めて解決できる。
- **opencv-python の最新版 (5.1.0.95) は、Mac 用の wheel が macOS 15 以降向けしか無い。**
  sdist はあるので、macOS 14 以前では uv も pip も古い版の wheel に下がらず、最新版を
  ソースからビルドしようとする (数十分。Xcode のコマンドラインツールが要る)。
- インターネットから落とした ZIP を展開したファイルには、macOS の隔離属性
  (com.apple.quarantine) が付き、初回の実行で Gatekeeper の確認が出る。
- 鑑定文の生成 (Ollama) と読み上げ (VOICEVOX) は別のアプリで、起動していないと
  鑑定文と読み上げが出ない。

## 決定

- リポジトリ直下に **`XRAnalyze.command`** を置く。Finder でダブルクリックすると
  ターミナルが開き、`packaging/bootstrap.sh` が Windows の `bootstrap.ps1` と同じ流れで動く。
  1. 初回だけ、uv (版は Windows と同じ 0.13.6 に固定) の Apple シリコン用を GitHub の
     リリースから取得する。
  2. uv で Python 3.13 と仮想環境を用意し、torch と `backend/requirements.txt` を入れる。
     依存を入れ直すのは `requirements.txt` の中身が変わったときだけ (`installed.txt` に記録)。
  3. Ollama と VOICEVOX が起動しているかを確かめ、起動していなければ
     「起動してください」と案内を出す。**起動はしない。** XR Analyze はそのまま起動する。
  4. `packaging/launcher.py` (Windows と同じ入口) で起動し、ブラウザで起動画面を開く。
- 取得したものは `~/Library/Application Support/XRAnalyze/` に置く。
- **Apple シリコン専用**にする。Intel Mac では理由を出して止める。
- `backend/requirements.txt` に `--only-binary opencv-python` を書き、OpenCV はビルド済みの
  wheel だけを使わせる。
- uv が入れた Python に、念のため `SSL_CERT_FILE` で certifi の証明書を使わせる。
- `.gitattributes` で `*.command` と `*.sh` を LF に固定し、git に実行の印 (100755) を付ける。

## 理由

- **Windows と同じ作りにする**: 依存の取得・入れ直しの判定・入口 (`launcher.py`) を
  そろえれば、片方で直したことをもう片方にも当てはめやすい。
- **`.command` にした**: ダブルクリックでターミナルが開き、そこにログと案内が出る。
  `.app` (アプリの形) にすると Dock に置けるが、ログが見えず、失敗の理由を利用者が
  読めない。署名していない `.app` は Gatekeeper の扱いも `.command` より面倒になる。
- **リポジトリの外に置く**: 新しい ZIP を展開し直しても、torch などの約 1GB を取り直さずに
  済む。`git clean` でも消えない。Windows で `%LOCALAPPDATA%` に置いたのと同じ理由。
- **Intel Mac を切った**: torch を 2.2 系に下げ、Python を 3.12 にすれば入る可能性はある。
  ただし torch 2.2 は numpy 2 と組み合わせられず、ultralytics などの新しい版とも
  合わなくなる。Intel Mac だけ別の依存の組み合わせを保つ手間に見合わない。
- **Ollama と VOICEVOX を起動しない**: どちらも利用者が自分で入れたアプリで、入れた場所や
  版、使うモデルが人によって違う。起動まで受け持つと、入っていない場合・別の場所に
  入っている場合の扱いが要る。起動していないことを伝えれば、利用者が自分で起動できる。
  起動していなくても検出と音声コマンドは動くので、止めずに案内だけにした。
- **案内は bootstrap.sh で出す**: 起動直後のターミナルに、ほかの準備の表示と並べて
  出せる。確かめ先は Ollama が `GET /api/version`、VOICEVOX が `GET /version`。
  `OLLAMA_URL` / `VOICEVOX_URL` を変えていればその値で確かめ、`TTS_BACKEND` が
  `voicevox` 以外なら VOICEVOX は確かめない。
- **OpenCV を wheel だけにする**: bootstrap.sh のコマンドではなく `requirements.txt` に書いた。
  README の手順で自分で venv を作る場合 (pip) にも同じ問題が起きるため。pip も uv も
  requirements ファイルのこの指定を読む。`--only-binary :all:` にしないのは、vosk が依存する
  srt に sdist しか無いため。macOS 14 を対象にした解決で 5.0.0.93 (macOS 13 以降向けの wheel)、
  macOS 12 で 4.10.0.84 が選ばれ、Windows と macOS 15 は今までどおり 5.1.0.95 のままになる
  (2026-11-30、`uv pip compile` と `pip download` で確認)。
- **証明書は念のため**: uv が入れる Python (python-build-standalone) は
  `/private/etc/ssl/cert.pem` を見る作りで、macOS にはこのファイルがあるので、通常は
  設定しなくても証明書の検証は通る (python.org の Python で「Install Certificates.command」が
  要るのとは事情が違う)。ただし Mac の実機で確かめられていないので、音声モデル
  ([ADR-0045](0045-voice-commands.md)) の取得 (標準ライブラリの urllib) も、検出モデルの取得
  (requests = certifi) と同じ証明書にそろえておく。設定するのはインストールの後なので、
  uv と curl には効かない。
- **venv を作り直すときは記録も消す**: venv の中の python が動かないとき (中身の Python を
  消した等) は venv ごと作り直す。そのとき導入済みの記録 (`installed.txt`) が残っていると
  依存の導入が飛ばされるので、一緒に消す。
- **bash 3.2 で書く**: macOS 標準の bash は 3.2 のまま。`set -u` のもとで引数の無い
  `"$@"` が未定義扱いで止まる不具合があるため `${1+"$@"}` と書く。

## 結果

- clone した (または ZIP を展開した) フォルダの `XRAnalyze.command` をダブルクリックすれば
  起動する。初回はダウンロード約 300MB (展開後約 1GB) で数分かかる。2 回目からはすぐ起動する。
- **引き受けた制約**: macOS 14 以前では OpenCV が 5.0 系 (macOS 12 なら 4.10) になり、
  macOS 15 以降と版がそろわない。
- **引き受けた制約**: Intel Mac では動かない。
- **引き受けた制約**: ZIP から展開した場合は、初回に Gatekeeper の確認を通す必要がある。
  macOS 15 以降は右クリックの「開く」では通せず、システム設定から許可する
  ([mac.md](../mac.md) に手順)。
- **引き受けた制約**: カメラとマイクの使用の許可は、起動に使ったターミナルのアプリに付く。
- **確認の範囲**: 手元に Mac が無く、実機では試していない。別のレビュー (Opus) で、上の
  OpenCV の問題、証明書の理由の誤り、venv を作り直したときの記録の残り、カメラの許可直後に
  一覧に出ないことなどの指摘を受けて直した。確かめたのは次のとおり。
  - `bash -n` による文法の確認
  - uv の Apple シリコン用 tar.gz の中身 (`uv-aarch64-apple-darwin/uv` と `uvx`、どちらも実行可)
  - macOS aarch64 / x86_64 での依存の解決 (上記)
  - Git Bash の上で sysctl・curl・uv・python を偽物に差し替えた通し実行: 初回の準備、
    2 回目の省略、Intel Mac での停止、Ollama・VOICEVOX の案内、`TTS_BACKEND=say` での
    VOICEVOX の確認の省略、引数の受け渡し、証明書の設定
