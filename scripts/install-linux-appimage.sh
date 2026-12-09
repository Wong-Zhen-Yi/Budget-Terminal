#!/usr/bin/env bash
# One-enter Linux install: download the packaged AppImage (once) and open it.
# Usage:  bash scripts/install-linux-appimage.sh
#    or:  curl -fsSL https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/install-linux-appimage.sh | bash
set -euo pipefail

url="${BUDGET_TERMINAL_APPIMAGE_URL:-https://github.com/Wong-Zhen-Yi/Budget-Terminal/releases/latest/download/Budget-Terminal.AppImage}"
install_dir="${BUDGET_TERMINAL_APPIMAGE_DIR:-$HOME/.local/share/budget-terminal}"
dest="$install_dir/Budget-Terminal.AppImage"

case "$(uname -m)" in
  x86_64|amd64) ;;
  *)
    echo 'The packaged Linux build is x86_64 only. Use the source launcher on this machine instead:' >&2
    echo '  git clone https://github.com/Wong-Zhen-Yi/Budget-Terminal.git && cd Budget-Terminal && sh scripts/launch-posix.sh' >&2
    exit 1
    ;;
esac

command -v curl >/dev/null 2>&1 || {
  echo 'Install curl (for example: sudo apt install curl), then run this again.' >&2
  exit 1
}

mkdir -p "$install_dir"

if [[ ! -x "$dest" || "${1:-}" == '--reinstall' ]]; then
  if [[ "${1:-}" == '--reinstall' ]]; then
    shift
  fi
  echo "Downloading Budget Terminal AppImage to $dest ..."
  tmp="$(mktemp "$install_dir/Budget-Terminal.AppImage.XXXXXX")"
  trap 'rm -f "$tmp"' EXIT
  curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
    --progress-bar "$url" --output "$tmp"
  mv -f "$tmp" "$dest"
  trap - EXIT
  chmod +x "$dest"
fi

echo 'Starting Budget Terminal ...'
has_fuse2=0
if ldconfig -p 2>/dev/null | grep -q 'libfuse\.so\.2'; then
  has_fuse2=1
elif ls /lib/*/libfuse.so.2 /usr/lib/*/libfuse.so.2 >/dev/null 2>&1; then
  has_fuse2=1
fi

if [[ "$has_fuse2" -eq 1 ]]; then
  exec "$dest" "$@"
fi

# Newer Ubuntu/Debian often ship only FUSE 3. Extract once, then run AppRun.
extract_dir="$install_dir/appimage-root"
if [[ ! -x "$extract_dir/AppRun" || "${BUDGET_TERMINAL_APPIMAGE_REEXTRACT:-}" == '1' ]]; then
  echo 'FUSE 2 is not available; extracting the AppImage once (no administrator access) ...'
  stage="$(mktemp -d "$install_dir/extract-XXXXXX")"
  trap 'rm -rf "$stage"' EXIT
  (cd "$stage" && "$dest" --appimage-extract >/dev/null)
  rm -rf "$extract_dir"
  mv "$stage/squashfs-root" "$extract_dir"
  rm -rf "$stage"
  trap - EXIT
fi
exec "$extract_dir/AppRun" "$@"
