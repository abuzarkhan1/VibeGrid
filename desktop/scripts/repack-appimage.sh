#!/usr/bin/env bash
set -euo pipefail

# EXTERNAL(Linux / WebKitGTK): Ubuntu-bundled WebKitGTK/GLib/GStreamer libraries fail EGL
# initialization against newer host Mesa (EGL_BAD_PARAMETER) and cause ABI mismatches on rolling
# distros, and repacking invalidates any pre-repack Tauri .AppImage.sig.

APPIMAGETOOL_VERSION="1.9.1"
APPIMAGETOOL_SHA256="ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if (( $# > 1 )); then
  echo "Usage: $0 [path/to/AppImage]" >&2
  exit 2
fi

if (( $# == 1 )); then
  appimage="$1"
else
  shopt -s nullglob
  candidates=("$repo_root"/target/release/bundle/appimage/*.AppImage)
  shopt -u nullglob
  if (( ${#candidates[@]} != 1 )); then
    echo "Expected exactly one AppImage under target/release/bundle/appimage, found ${#candidates[@]}" >&2
    exit 1
  fi
  appimage="${candidates[0]}"
fi

if [[ "$(uname -m)" != "x86_64" ]]; then
  echo "repack-appimage.sh only supports x86_64 hosts" >&2
  exit 1
fi

appimage="$(readlink -f "$appimage")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

tools_dir="${XDG_CACHE_HOME:-$HOME/.cache}/vibegrid-build"
appimagetool="$tools_dir/appimagetool-$APPIMAGETOOL_VERSION-x86_64.AppImage"
mkdir -p "$tools_dir"
if [[ ! -f "$appimagetool" ]] || ! sha256sum --quiet -c <<<"$APPIMAGETOOL_SHA256  $appimagetool" 2>/dev/null; then
  curl -fsSL --retry 3 -o "$appimagetool.part" \
    "https://github.com/AppImage/appimagetool/releases/download/$APPIMAGETOOL_VERSION/appimagetool-x86_64.AppImage"
  if ! sha256sum --quiet -c <<<"$APPIMAGETOOL_SHA256  $appimagetool.part"; then
    echo "appimagetool checksum mismatch" >&2
    rm -f "$appimagetool.part"
    exit 1
  fi
  mv "$appimagetool.part" "$appimagetool"
fi
chmod +x "$appimagetool"

chmod +x "$appimage"
offset="$(APPIMAGE_EXTRACT_AND_RUN=1 "$appimage" --appimage-offset | tr -d '[:space:]')"
if ! [[ "$offset" =~ ^[0-9]+$ ]] || (( offset < 65536 )); then
  echo "Could not read AppImage runtime offset from $appimage" >&2
  exit 1
fi
head -c "$offset" "$appimage" > "$work/runtime"
(cd "$work" && APPIMAGE_EXTRACT_AND_RUN=1 "$appimage" --appimage-extract >/dev/null)
appdir="$work/squashfs-root"

if [[ ! -x "$appdir/usr/bin/vibegrid" ]]; then
  echo "Unexpected AppImage layout: usr/bin/vibegrid is missing" >&2
  exit 1
fi

# EXTERNAL(linuxdeploy / GTK): The linuxdeploy GTK hook forces GDK_BACKEND=x11 and points
# GStreamer, GTK, and GIO module paths into the AppImage bundle.
rm -rf "$appdir/usr/lib" "$appdir/apprun-hooks" "$appdir/AppRun.wrapped" "$appdir/AppRun"

cat > "$appdir/AppRun" <<'APPRUN'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"

webkit_ok=
if [ -e /usr/lib/libwebkit2gtk-4.1.so.0 ] ||
   [ -e /usr/lib64/libwebkit2gtk-4.1.so.0 ] ||
   [ -e /usr/lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.0 ] ||
   [ -e /lib/x86_64-linux-gnu/libwebkit2gtk-4.1.so.0 ]; then
  webkit_ok=1
elif command -v ldconfig >/dev/null 2>&1 &&
     ldconfig -p 2>/dev/null | grep -q 'libwebkit2gtk-4\.1\.so\.0'; then
  webkit_ok=1
fi

if [ -z "$webkit_ok" ]; then
  # EXTERNAL(NixOS): NixOS ships ldconfig with an empty cache and stores WebKit in the Nix store
  # rather than /usr/lib, so an ldconfig probe cannot find host WebKitGTK there.
  cat >&2 <<'EOF'
VibeGrid needs WebKitGTK 4.1 on the host. If startup fails, install it:
  Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0
  Fedora:        sudo dnf install webkit2gtk4.1
  Arch:          sudo pacman -S webkit2gtk-4.1
EOF
fi

exec "$HERE/usr/bin/vibegrid" "$@"
APPRUN
chmod +x "$appdir/AppRun"

leftover="$(find "$appdir" \( -name '*.so' -o -name '*.so.*' \) -print -quit)"
if [[ -n "$leftover" ]]; then
  echo "Bundled shared library still present after repack: ${leftover#"$appdir"/}" >&2
  exit 1
fi

(cd "$work" && ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$appimagetool" --appimage-extract-and-run \
  --no-appstream --runtime-file "$work/runtime" "$appdir" "$work/out.AppImage" >/dev/null)

chmod +x "$work/out.AppImage"
mv "$work/out.AppImage" "$appimage"
echo "Repacked $appimage against host WebKitGTK ($(du -h "$appimage" | cut -f1))"
