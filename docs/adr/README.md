# 設計判断の記録 (ADR)

このディレクトリは XR Analyze の **Architecture Decision Record** を置く場所です。
「なぜこう作ったか」はここにあります。「どう使うか」はリポジトリ直下の
[README.md](../../README.md) にあります。

1つのファイルが1つの決定に対応します。決定を変えるときは既存ファイルを書き換えず、
新しい ADR を追加して古い方のステータスを `置換 (ADR-XXXX による)` にしてください。
決定の経緯を消さずに残すことが ADR の目的です。

新規作成は [0000-adr-template.md](0000-adr-template.md) を複製して始めます。

> 記録日はいずれも 2026-08-18 です。実装と README・コード内コメントに散在していた
> 判断を、後から遡って ADR に整理したためで、実際に決めた時点とは異なります。

## 一覧

| # | 決定 | 主な対象 |
|---|---|---|
| [0001](0001-monorepo-layout.md) | バックエンドとフロントを1リポジトリでディレクトリ分離する | リポジトリ全体 |
| [0002](0002-detection-streaming-contract.md) | 検出結果は JSON over WebSocket + 正規化座標を唯一の契約とする | `server.py` / `detector.py` |
| [0003](0003-label-localization.md) | 英語ラベルを契約に保ち、日本語表示名を併送する | `labels_ja.py` / `detector.py` |
| [0004](0004-config-resolution-order.md) | 設定は環境変数で上書きし、調整値は 環境変数 > 保存ファイル > 既定値 で解決する | `config.py` |
| [0005](0005-camera-selection.md) | カメラは CAM_INDEX > 名前一致 > index 0 の順で選ぶ | `config.py` / `devices.py` |
| [0006](0006-single-background-pipeline.md) | 取得と推論を単一の背景スレッドに集約し、最新の1件だけを保持する | `pipeline.py` |
| [0007](0007-viewport-crop-calibration.md) | グラスとの視界合わせはカメラ側の中央クロップで行う | `camera.py` |
| [0008](0008-calibration-persistence.md) | 合わせ込み値を calib.json にアトミックに永続化する | `calib_store.py` |
| [0009](0009-inference-device-selection.md) | 推論デバイスを DEVICE > MPS > CUDA > CPU で自動選択する | `config.py` |
| [0010](0010-client-side-display-policy.md) | 鑑定法と鑑定の固定はクライアント側の表示ポリシーとして閉じる | `frontend/index.html` |
| [0011](0011-gaze-target-selection.md) | 単体鑑定の対象は照準の包含 → 半径内の最近傍で決める | `frontend/index.html` |
| [0012](0012-lock-tracking-by-iou.md) | 固定対象は IoU による簡易追従で引き継ぐ | `frontend/index.html` |
| [0013](0013-overlay-coordinate-basis.md) | 枠は映像が実際に占める矩形を基準に配置する | `frontend/index.html` |
| [0014](0014-box-theme-and-dom-reuse.md) | 意匠は CSS で切り替え、枠の DOM は毎フレーム使い回す | `frontend/index.html` |
| [0015](0015-key-binding-policy.md) | 鑑定法の切替は 2 ストローク、修飾キー付きは触らない | `frontend/index.html` |
| [0016](0016-mask-free-fast-inference.md) | マスクを作らない推論経路を自前で持つ | `fast_infer.py` / `detector.py` |
| [0017](0017-decoupled-capture-thread.md) | カメラ取得を推論から切り離し、専用スレッドで回す | `pipeline.py` / `camera.py` |
| [0018](0018-vocabulary-restriction.md) | 検出語彙を実在の物体だけに絞る | `vocab.py` / `fast_infer.py` |
| [0019](0019-key-binding-policy-v2.md) | 矢印キーは鑑定の操作に充て、映像の調整は 'c' の中へ隔離する | `frontend/index.html` |
| [0020](0020-arrow-target-navigation.md) | 単体鑑定の対象は矢印の空間方向で選び替え、選択と固定を分ける | `frontend/index.html` |
| [0021](0021-mode-wheel-with-calibration.md) | 円盤は鑑定法ではなくモードを選び、調整も同じ輪に並べる | `frontend/index.html` |
| [0023](0023-rotating-mode-wheel.md) | モードの円盤はカーソルではなく盤そのものを回す | `frontend/index.html` |
| [0024](0024-llm-object-explanation.md) | 固定した物体の説明はローカルLLM (Ollama) で生成する | `server.py` / `config.py` / `frontend/index.html` |
| [0025](0025-inspector-voice-readout.md) | 鑑定文の読み上げは macOS 同梱の `say` で合成し、方式は差し替え可能にする | `tts.py` / `server.py` / `frontend/index.html` |
| [0026](0026-voicevox-character-voice.md) | 読み上げの既定を VOICEVOX のキャラクター音声にする | `tts.py` / `config.py` |
| [0027](0027-speech-prefetch-during-generation.md) | 読み上げ音声は鑑定文の生成中に先読みして合成する | `server.py` / `tts.py` |
| [0028](0028-readout-holds-the-target.md) | 読み上げている間は見失っても対象を解除しない | `frontend/index.html` |
| [0029](0029-mode-persistence.md) | 直前のモードを次の起動へ引き継ぐ | `frontend/index.html` |
| [0030](0030-wheel-turns-with-the-key.md) | ~~円盤は矢印の向きと同じ向きに回す~~ (0031 で置換) | `frontend/index.html` |
| [0031](0031-wheel-layout-restored.md) | 円盤の配置と回転の向きを ADR-0023 の形に戻す | `frontend/index.html` |
| [0032](0032-prompt-shutdown.md) | 終了は処理中のリクエストを待たずに打ち切る | `server.py` / `config.py` |
| [0033](0033-readout-wait-is-shown.md) | 読み上げの待ちは本文の下に帯で示す | `frontend/index.html` |
| [0034](0034-streams-close-themselves.md) | 終了の合図でストリームを自分から閉じる | `server.py` |
| [0035](0035-camera-auto-reconnect.md) | カメラ切断を検知して自動で再接続する | `pipeline.py` / `camera.py` / `frontend/index.html` |
| [0036](0036-llm-generation-latency.md) | 鑑定文生成の待ち時間を詰める (常駐 / MLXモデル / プロンプト短縮) | `server.py` / `config.py` |
| [0037](0037-branch-specific-prompt-rejected.md) | 分岐別プロンプトは採用しない (出力長が変わらないため) | — |
| [0038](0038-explain-persistent-cache.md) | 鑑定文キャッシュをディスクに永続化し、事前生成する | `explain.py` / `server.py` / `precompute_explain.py` |
| [0039](0039-speak-persistent-cache.md) | 読み上げ音声をディスクへ永続化する | `speak_cache.py` / `server.py` / `precompute_speak.py` / `config.py` |
| [0040](0040-default-model-yoloe.md) | 既定の検出モデルを YOLOE-pf (yoloe-11l-seg-pf.pt) にする | `config.py` |
| [0041](0041-windows-camera-support.md) | Windows ではカメラ名を DirectShow で列挙し、MJPG で開く | `devices.py` / `camera.py` / `config.py` |
| [0042](0042-windows-exe-packaging.md) | Windows 向けに PyInstaller のフォルダ形式で exe を作り、CUDA 版 torch を同梱する | `paths.py` / `packaging/` / `build_exe.ps1` |
| [0043](0043-startup-selection-screen.md) | 起動画面でカメラと検出モデルを選んでから検出を始める | `server.py` / `startup.py` / `models.py` / `frontend/setup.html` |
| [0044](0044-zip-bootstrap-launcher.md) | Download ZIP からは exe でなく起動用 .bat で動かし、依存は初回に取得する | `XRAnalyze.bat` / `packaging/bootstrap.ps1` |
| [0045](0045-voice-commands.md) | 音声コマンドは Vosk で言葉を絞って PC の中で聞き取り、判断はブラウザで行う | `voice.py` / `server.py` / `config.py` / `frontend/app.js` |
| [0046](0046-mac-launcher.md) | macOS は XRAnalyze.command のダブルクリックで起動し、依存は初回に取得する | `XRAnalyze.command` / `packaging/bootstrap.sh` |
| [0047](0047-avfoundation-index-order.md) | macOS のカメラ名は OpenCV と同じく uniqueID 順に並べる | `devices.py` |
| [0048](0048-mic-permission.md) | macOS ではマイクの許可を開く前に確かめ、拒否されていれば画面とログで知らせる | `voice.py` / `packaging/bootstrap.sh` / `frontend/app.js` |
| [0049](0049-speech-autoplay-unlock.md) | 読み上げは 1 つの audio 要素を最初の操作で解禁して使い回し、止められたら報せる | `frontend/app.js` |
| [0050](0050-voice-release-command.md) | 声で固定を外す「解除」を足し、キーの Esc と同じ動きにする | `voice.py` / `frontend/app.js` |
| [0051](0051-server-side-speech-playback.md) | 画面をこの PC で開いているときは、読み上げをサーバが PC のスピーカーで鳴らす | `playback.py` / `server.py` / `frontend/app.js` |
| [0052](0052-power-level-scouter-mode.md) | 人と動物の「戦闘力」を測る測定モードを円盤の4番目に加える | `frontend/power.js` / `frontend/app.js` / `frontend/style.css` / `backend/physique.py` / `backend/server.py` / `backend/config.py` |

> **0022 は欠番です。** 矢印の選び替えを「軸に沿った輪」にして端で一周させる決定を
> 一度入れましたが、要求の読み違いだったため実装ごと取り消しました。経緯は
> `git log` に残っています。番号は再利用しません。
