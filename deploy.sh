#!/bin/sh
# このリポジトリが正。ここから公開ディレクトリへ配る。
# 実行後、FTP で mcp/canvas/index.html と mcp/canvas/barge-in.js の2つを上げる。
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HERE/../mcp/canvas"
[ -d "$DEST" ] || { echo "見つかりません: $DEST"; exit 1; }
for f in index.html barge-in.js index.ja.html; do
  cp "$HERE/$f" "$DEST/$f" && echo "→ mcp/canvas/$f"
done
echo
echo "FTP で上げるのは index.html と barge-in.js の2つです。"
