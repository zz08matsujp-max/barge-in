#!/bin/sh
# このリポジトリが正。ここから公開ディレクトリへ配る。
# 実行後、FTP で mcp/canvas/ の index.html / barge-in.js / examples/doc.html を上げる。
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
DEST="$HERE/../mcp/canvas"
[ -d "$DEST" ] || { echo "見つかりません: $DEST"; exit 1; }
mkdir -p "$DEST/examples"
for f in index.html barge-in.js index.ja.html; do
  cp "$HERE/$f" "$DEST/$f" && echo "→ mcp/canvas/$f"
done
cp "$HERE/examples/doc.html" "$DEST/examples/doc.html" && echo "→ mcp/canvas/examples/doc.html"
echo
echo "FTP で上げるのは3つです:"
echo "  index.html / barge-in.js / examples/doc.html"
