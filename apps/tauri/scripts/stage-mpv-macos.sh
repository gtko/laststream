#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
out="${1:-$here/src-tauri/target/mpv-stage}"
rm -rf "$out"
mkdir -p "$out"
mpv_lib="$(brew --prefix mpv)/lib/libmpv.2.dylib"
test -f "$mpv_lib"
cp "$mpv_lib" "$out/libmpv.2.dylib"
chmod u+w "$out/libmpv.2.dylib"
install_name_tool -id @rpath/libmpv.2.dylib "$out/libmpv.2.dylib"
dylibbundler -of -b -cd -x "$out/libmpv.2.dylib" -d "$out" -p @rpath/ >/dev/null
for lib in "$out"/*.dylib; do
  while read -r rpath; do
    [ -n "$rpath" ] && install_name_tool -delete_rpath "$rpath" "$lib" 2>/dev/null || true
  done < <(otool -l "$lib" | awk '/cmd LC_RPATH/{getline; getline; print $2}')
done
ln -sf libmpv.2.dylib "$out/libmpv.dylib"
for lib in "$out"/*.dylib; do
  [ -L "$lib" ] && continue
  codesign --force --sign - "$lib"
done
python3 - "$out" <<'PY'
import json, os, sys
out = sys.argv[1]
libs = sorted(os.path.join(out, f) for f in os.listdir(out) if f.endswith('.dylib') and not os.path.islink(os.path.join(out, f)))
json.dump({"bundle": {"macOS": {"frameworks": libs}}}, open(os.path.join(out, 'frameworks.json'), 'w'), indent=2)
print(f"{len(libs)} bibliothèques prêtes dans {out}")
PY
