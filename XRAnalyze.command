#!/bin/bash
# XR Analyze の起動 (macOS)。Finder でダブルクリックするとターミナルが開いて起動する。
# 初回は Python と依存を取得するので時間がかかる。2 回目からはすぐ起動する。
# 詳しくは docs/mac.md
exec /bin/bash "$(cd "$(dirname "$0")" && pwd)/packaging/bootstrap.sh" "$@"
