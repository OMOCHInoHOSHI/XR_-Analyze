# ADR-0044: Download ZIP からは exe でなく起動用 .bat で動かし、依存は初回に取得する

- ステータス: 承認済み
- 記録日: 2026-11-20
- 関連: [ADR-0042](0042-windows-exe-packaging.md), [ADR-0043](0043-startup-selection-screen.md)

## 文脈

GitHub の develop ブランチを **Download ZIP** して展開しただけで、すぐ起動できるようにしたい。
develop は「Windows へコピーしてそのまま使う」ためのブランチで、キャッシュやモデルも
コミットしてある。

最初に考えたのは、ビルドした exe のフォルダ ([ADR-0042](0042-windows-exe-packaging.md))
をそのまま develop に入れることだった。しかし次の理由で成り立たない (2026-11-20 に実測)。

- exe のフォルダは約 3.2GB、ファイル数は約 5000。
- 100MB を超えるファイルが 10 個ある (`cublasLt64_13.dll` 478MB、`torch_cuda.dll` 423MB、
  `torch_cpu.dll` 306MB など。CUDA 版 torch の DLL)。GitHub は 100MB を超えるファイルの
  push を拒否する。
- Git LFS に載せれば push はできる。ただし Download ZIP に LFS の実体を含めるには
  リポジトリ設定が要り、ダウンロードのたびに約 3GB の LFS 帯域を使う。ビルドし直すたびに
  LFS の容量も約 3GB ずつ増える。

## 決定

- リポジトリ直下に **`XRAnalyze.bat`** を置く。ダブルクリックすると
  `packaging/bootstrap.ps1` が次を行う。
  1. 初回だけ、uv (Python と依存の導入ツール。単体の exe) を GitHub のリリースから取得する。
     版は固定する。
  2. uv で Python 3.13 と仮想環境を用意し、torch を入れる。`nvidia-smi` があれば
     CUDA 13.0 版 (ADR-0042 と同じ理由)、無ければ CPU 版。続けて `backend/requirements.txt` を入れる。
  3. `packaging/launcher.py` (exe と同じ入口) でサーバを起動し、ブラウザで起動画面を開く。
- 取得したものは `%LOCALAPPDATA%\XRAnalyze\` に置く。uv のキャッシュも同じ場所にして、
  ハードリンクで二重持ちを避ける。
- 依存を入れ直すのは、`requirements.txt` の中身か torch の種類 (cu130 / cpu) が
  変わったときだけ。記録は `installed.txt` に残す。
- exe ([ADR-0042](0042-windows-exe-packaging.md)) はそのまま残す。手元でビルドして、
  フォルダごと渡す配り方には引き続き使える。

## 理由

- **リポジトリを軽く保てる**: 実体の DLL を git に入れないので、clone も ZIP も今の大きさの
  まま。LFS の帯域や容量の上限も気にしなくてよい。
- **Python の事前インストールが要らない**: uv は単体の exe で、Python 本体も自分で取得する。
  ZIP を展開した人に、Python の導入や PATH の設定を求めずに済む。
- **展開先に置かない**: torch の中は site-packages からの相対で最長 129 文字のパスがある。
  ダウンロードフォルダの深いところへ展開すると、Windows のパス長 260 文字に近づく。
  `%LOCALAPPDATA%` 直下なら余裕がある。さらに、新しい ZIP を展開し直しても数 GB を
  取り直さずに済む。
- **.bat は ASCII だけで書く**: `cmd.exe` はバッチを OEM コードページで読むので、UTF-8 の
  日本語があると行が壊れることがある。日本語の案内は BOM 付き UTF-8 の .ps1 側に置く。
  PowerShell の実行ポリシーは `-ExecutionPolicy Bypass` で、この起動に限って外す。
- **代替案**: GitHub Releases に exe の zip を置く案は、1 ファイル 2GB の上限で分割が要る。
  そのうえ「develop の Download ZIP で動く」という要件を満たさない。exe を CPU 版にして
  小さくする案は、100MB 超の DLL (`torch_cpu.dll` 306MB) が残るうえ、GPU を使えなくなる。

## 結果

- develop の Download ZIP を展開して `XRAnalyze.bat` をダブルクリックすれば起動する。
  初回は依存の取得に 5〜15 分かかる (GPU 版で約 3GB)。2 回目からはすぐ起動する。
- 初回はネット接続が必須。オフラインの PC で使うには、従来どおり exe のフォルダを渡す。
- インターネットから落とした .bat なので、初回に Windows の確認
  (SmartScreen / 発行元の警告) が出ることがある。
- ログ・調整値・キャッシュは ZIP を展開したフォルダ (リポジトリのルート) に置かれる。
  開発時と同じ置き場所 (`backend/paths.py` の DATA_DIR)。

## 追記 (2026-11-30): 動かない venv は作り直し、導入済みの記録も消す

初めは「`venv\Scripts\python.exe` があるか」だけを見て venv を作るか決めていた。次の場合に
起動のたびに失敗し続けた ([ADR-0046](0046-mac-launcher.md) の macOS 版をレビューした際に、
同じ作りだと分かった)。

- 元にした Python (`%LOCALAPPDATA%\XRAnalyze\python\`) だけ消えた場合: `python.exe` は
  残るので venv は作り直されず、壊れた python で起動して失敗する。
- venv だけ消えた場合: venv は作り直されるが、導入済みの記録 (`installed.txt`) が
  残っているので依存の導入が飛ばされ、起動で import に失敗する。案内 (「`%LOCALAPPDATA%\XRAnalyze`
  を消す」) は準備の失敗時にしか出ないので、利用者には直し方が分からない。

python を実際に動かして確かめ (`python -c "pass"`)、動かなければ venv を消して作り直し、
導入済みの記録も消して依存を入れ直させるようにした。確かめに空の `-c ""` を使わないのは、
Windows PowerShell 5.1 が空文字の引数を落とし、`python -c` だけになって必ず失敗するため
(動く venv まで毎回作り直してしまう。この修正の試験で実際に起きた)。

本物の uv で venv を作り、依存の導入だけを偽物にして、初回・2 回目 (何もしない)・
元の Python を消した場合・venv の python.exe を消した場合・直った後の起動を確かめた。
