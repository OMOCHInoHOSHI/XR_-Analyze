#!/bin/bash
# XR Analyze をソース一式から起動する (macOS。XRAnalyze.command から呼ばれる)。
#
# GitHub の Download ZIP を展開しただけの状態でも、ダブルクリックで動くようにする。
# 初回だけ uv (Python と依存の導入ツール) で Python 3.13 と依存一式を自動で取得し、
# 2回目以降はそのまま起動する。Windows の packaging/bootstrap.ps1 と同じ流れ
# (理由: docs/adr/0046-mac-launcher.md, docs/adr/0044-zip-bootstrap-launcher.md)。
#
# 取得したものは ~/Library/Application Support/XRAnalyze/ に置く (ZIP の展開先ではなく)。
# 新しい ZIP を展開し直しても、数 GB を取り直さずに済む。消せば初回からやり直しになる。
#
# macOS 標準の bash 3.2 で動くように書く (連想配列・${var,,} などは使わない)。
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"     # リポジトリ (ZIP の展開先) のルート
RT="$HOME/Library/Application Support/XRAnalyze"
UV_VERSION="0.13.6"
UV="$RT/uv/uv"
VENV="$RT/venv"
PY="$VENV/bin/python"
MARKER="$RT/installed.txt"

# uv のキャッシュと Python も同じ場所へ。同じボリュームなら uv はハードリンク
# (APFS ではクローン) で済ませるので、数 GB が二重にならない。
export UV_CACHE_DIR="$RT/cache"
export UV_PYTHON_INSTALL_DIR="$RT/python"

cyan() { printf '\033[36m%s\033[0m\n' "$*"; }
yellow() { printf '\033[33m%s\033[0m\n' "$*"; }
red() { printf '\033[31m%s\033[0m\n' "$*"; }

fail() {
    echo ""
    red "[setup] 準備に失敗しました: $*"
    echo "[setup] ネット接続を確かめて、もう一度 XRAnalyze.command を実行してください。"
    echo "[setup] 直らないときは次のフォルダを削除してから実行すると、最初からやり直します。"
    echo "        $RT"
    read -r -p "Enter キーで閉じます" _
    exit 1
}

# --- 0. 対応する Mac か ---
# Intel Mac 向けの torch は 2.2 系で止まっていて、Python 3.13 用が無い。
# Rosetta でターミナルが動いていると uname -m は x86_64 を返すので、CPU そのものを見る。
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != "1" ]; then
    red "[setup] この Mac (Intel) では動きません。Apple シリコン (M1 以降) の Mac が必要です。"
    echo "[setup] 検出に使う torch が、Intel Mac 向けの新しい版を出していないためです。"
    read -r -p "Enter キーで閉じます" _
    exit 1
fi

mkdir -p "$RT" || fail "$RT を作れません"

# --- 1. uv ---
if [ ! -x "$UV" ]; then
    cyan "[setup] 初回の準備をします。Python と依存 (約 1GB) を取得するため、"
    cyan "[setup] 回線によって 3〜10 分ほどかかります。2 回目からはすぐ起動します。"
    echo "[setup] uv $UV_VERSION を取得しています..."
    url="https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-aarch64-apple-darwin.tar.gz"
    tmp="$RT/uv-download"
    rm -rf "$tmp" && mkdir -p "$tmp" "$RT/uv" || fail "$RT に書き込めません"
    curl -fsSL "$url" -o "$tmp/uv.tar.gz" || fail "uv を取得できません ($url)"
    tar -xzf "$tmp/uv.tar.gz" -C "$tmp" || fail "uv を展開できません"
    # 中身は uv-aarch64-apple-darwin/uv と uvx
    mv -f "$tmp"/uv-aarch64-apple-darwin/uv "$tmp"/uv-aarch64-apple-darwin/uvx "$RT/uv/" \
        || fail "uv を置けません"
    rm -rf "$tmp"
fi

# --- 2. Python と venv ---
if [ ! -x "$PY" ]; then
    echo "[setup] Python 3.13 と仮想環境を用意しています..."
    "$UV" venv "$VENV" --python 3.13 --python-preference only-managed --quiet \
        || fail "Python 3.13 を用意できません"
fi

# --- 3. 依存 ---
# Mac の torch は PyPI の通常版で GPU (MPS) を使える。CUDA 版のような選び分けは要らない。
REQ="$ROOT/backend/requirements.txt"
want="mps $(shasum -a 256 "$REQ" | cut -d ' ' -f 1)"
have="$(cat "$MARKER" 2>/dev/null)"
if [ "$have" != "$want" ]; then
    echo "[setup] torch を入れています (約 500MB)..."
    "$UV" pip install --python "$PY" torch torchvision || fail "torch を入れられません"
    echo "[setup] そのほかの依存を入れています..."
    "$UV" pip install --python "$PY" -r "$REQ" || fail "依存を入れられません"
    printf '%s\n' "$want" > "$MARKER"
    cyan "[setup] 準備ができました。"
fi

# --- 4. 証明書 ---
# uv が入れる Python は macOS のキーチェーンを見ないため、HTTPS で証明書の検証に
# 失敗することがある (音声モデル・検出モデルのダウンロード)。certifi の証明書を使わせる。
# 利用者が自分で指定していれば、そちらを優先する。
if [ -z "${SSL_CERT_FILE:-}" ]; then
    cert="$("$PY" -c 'import certifi; print(certifi.where())' 2>/dev/null)"
    [ -n "$cert" ] && export SSL_CERT_FILE="$cert"
fi

# --- 5. Ollama と VOICEVOX ---
# どちらも別のアプリなので、ここでは起動しない。動いていなければ案内だけ出す。
# 無くても検出と音声コマンドは動く (鑑定文・読み上げが出ないだけ)。
OLLAMA_URL="${OLLAMA_URL:-http://localhost:11434}"
VOICEVOX_URL="${VOICEVOX_URL:-http://localhost:50021}"
TTS="$(printf '%s' "${TTS_BACKEND:-voicevox}" | tr '[:upper:]' '[:lower:]')"
missing=""
if ! curl -fs -m 2 "$OLLAMA_URL/api/version" > /dev/null 2>&1; then
    missing="yes"
    yellow "[check] Ollama が起動していません。Ollama を起動してください。"
    echo   "        起動していないと、鑑定ウィンドウに鑑定文が出ません ($OLLAMA_URL)"
fi
if [ "$TTS" = "voicevox" ] && ! curl -fs -m 2 "$VOICEVOX_URL/version" > /dev/null 2>&1; then
    missing="yes"
    yellow "[check] VOICEVOX が起動していません。VOICEVOX を起動してください。"
    echo   "        起動していないと、鑑定文が読み上げられません ($VOICEVOX_URL)"
fi
if [ -n "$missing" ]; then
    echo "        アプリはこのまま起動します。後から起動すれば、その時点から使えます。"
    echo ""
fi

# --- 6. 起動 ---
# Windows と同じ入口 (packaging/launcher.py) を使う。ログ (XRAnalyze.log) と、エラー時に
# Enter を待ってから閉じる動作もそちらが受け持つ。
cd "$ROOT" || fail "$ROOT に移れません"
# ${1+"$@"}: 引数が無いとき bash 3.2 の set -u は "$@" を未定義として止まるため
exec "$PY" "$ROOT/packaging/launcher.py" --open-browser ${1+"$@"}
