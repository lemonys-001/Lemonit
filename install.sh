#!/usr/bin/env bash
#
# Lemonit installer for Linux.
#
#   ./install.sh                     # latest release, best format for this system
#   ./install.sh --format appimage   # force a portable AppImage (no root needed)
#   ./install.sh --version v1.1.0    # pin a version
#   ./install.sh --uninstall
#
# Picks .deb on Debian/Ubuntu, .rpm on Fedora/openSUSE, and falls back to a
# portable AppImage or tarball installed into your home directory when you have
# no root. Downloads are verified against the release's SHA256SUMS.txt.

set -euo pipefail

REPO="${LEMONIT_REPO:-lemonys-001/Lemonit}"
# Overridable so forks, mirrors and the test-suite can point elsewhere.
API="${LEMONIT_API_BASE:-https://api.github.com/repos/${REPO}}"
DL="${LEMONIT_DL_BASE:-https://github.com/${REPO}/releases/download}"

VERSION=""
FORMAT="auto"
PREFIX="${HOME}/.local"
UNINSTALL=0
VERIFY=1
ASSUME_YES=0

bold() { printf '\033[1m%s\033[0m\n' "$*"; }
info() { printf '  %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31mx\033[0m %s\n' "$*" >&2; exit 1; }

usage() {
  sed -n '3,12p' "$0" | sed 's/^# \{0,1\}//'
  cat <<'EOF'

Options:
  --version vX.Y.Z   Install a specific release (default: latest)
  --format FORMAT    auto | deb | rpm | appimage | tar   (default: auto)
  --prefix DIR       Base dir for user-local installs (default: ~/.local)
  --uninstall        Remove Lemonit
  --no-verify        Skip SHA-256 verification
  -y, --yes          Do not prompt before system-wide changes
  -h, --help         Show this help
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --version) VERSION="${2:-}"; shift 2 ;;
    --version=*) VERSION="${1#*=}"; shift ;;
    --format) FORMAT="${2:-}"; shift 2 ;;
    --format=*) FORMAT="${1#*=}"; shift ;;
    --prefix) PREFIX="${2:-}"; shift 2 ;;
    --prefix=*) PREFIX="${1#*=}"; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --no-verify) VERIFY=0; shift ;;
    -y|--yes) ASSUME_YES=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (try --help)" ;;
  esac
done

[ "$(uname -s)" = "Linux" ] || die "This installer is for Linux. Use the .exe/.dmg from the releases page on Windows/macOS."

case "$(uname -m)" in
  x86_64|amd64) ARCH="x64" ;;
  aarch64|arm64) ARCH="arm64" ;;
  armv7l|armv7) ARCH="arm32" ;;
  *) die "Unsupported CPU: $(uname -m). Builds exist for x86_64, aarch64 and armv7l." ;;
esac

have() { command -v "$1" >/dev/null 2>&1; }

fetch() { # fetch <url> <dest>
  if have curl; then curl -fsSL --retry 3 -o "$2" "$1"
  elif have wget; then wget -q -O "$2" "$1"
  else die "Need curl or wget to download files."; fi
}
fetch_text() {
  if have curl; then curl -fsSL --retry 3 "$1"
  elif have wget; then wget -q -O - "$1"
  else die "Need curl or wget."; fi
}

SUDO=""
if [ "$(id -u)" -ne 0 ] && have sudo; then SUDO="sudo"; fi
can_root() { [ "$(id -u)" -eq 0 ] || [ -n "$SUDO" ]; }

confirm() {
  [ "$ASSUME_YES" -eq 1 ] && return 0
  [ -t 0 ] || return 0
  printf '%s [y/N] ' "$1"
  read -r reply
  case "$reply" in y|Y|yes|YES) return 0 ;; *) die "Cancelled." ;; esac
}

APP_DIR="${PREFIX}/share/Lemonit"
BIN_DIR="${PREFIX}/bin"
DESKTOP_DIR="${PREFIX}/share/applications"
ICON_DIR="${PREFIX}/share/icons/hicolor/512x512/apps"

# ------------------------------------------------------------------ uninstall
if [ "$UNINSTALL" -eq 1 ]; then
  bold "Uninstalling Lemonit"
  if have dpkg && dpkg -s lemonit >/dev/null 2>&1; then
    confirm "Remove the system package with apt/dpkg?"
    ${SUDO:+$SUDO} apt-get remove -y lemonit 2>/dev/null || ${SUDO:+$SUDO} dpkg -r lemonit
  elif have rpm && rpm -q lemonit >/dev/null 2>&1; then
    confirm "Remove the system RPM?"
    if have dnf; then ${SUDO:+$SUDO} dnf remove -y lemonit
    elif have zypper; then ${SUDO:+$SUDO} zypper remove -y lemonit
    else ${SUDO:+$SUDO} rpm -e lemonit; fi
  fi
  rm -rf "$APP_DIR"
  rm -f "$BIN_DIR/lemonit" "$BIN_DIR"/Lemonit-*.AppImage "$BIN_DIR/Lemonit.AppImage"
  rm -f "$DESKTOP_DIR/lemonit.desktop" "$ICON_DIR/lemonit.png"
  have update-desktop-database && update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
  bold "Done."
  exit 0
fi

# ------------------------------------------------------------------ resolve version
bold "Lemonit installer"
info "System: Linux $(uname -m) → linux-${ARCH}"

if [ -z "$VERSION" ]; then
  info "Looking up the latest release…"
  VERSION="$(fetch_text "${API}/releases/latest" | grep -m1 '"tag_name"' | sed -E 's/.*"tag_name"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')"
  [ -n "$VERSION" ] || die "Could not determine the latest release. Pass --version vX.Y.Z."
fi
case "$VERSION" in v*) ;; *) VERSION="v${VERSION}" ;; esac
VER="${VERSION#v}"
info "Version: ${VERSION}"

asset() { printf '%s/%s/%s' "$DL" "$VERSION" "$1"; }

DEB_NAME="Lemonit-${VER}-linux-${ARCH}.deb"
RPM_NAME="Lemonit-${VER}-linux-${ARCH}.rpm"
APPIMAGE_NAME="Lemonit-${VER}-linux-${ARCH}.AppImage"
TAR_NAME="Lemonit-${VER}-linux-${ARCH}.tar.gz"
ZIP_NAME="Lemonit-${VER}-linux-${ARCH}.zip"

asset_exists() {
  if have curl; then curl -fsIL -o /dev/null "$1" 2>/dev/null
  else fetch_text "$1" >/dev/null 2>&1; fi
}

# ------------------------------------------------------------------ choose format
if [ "$FORMAT" = "auto" ]; then
  if have dpkg && can_root && asset_exists "$(asset "$DEB_NAME")"; then FORMAT="deb"
  elif have rpm && can_root && asset_exists "$(asset "$RPM_NAME")"; then FORMAT="rpm"
  elif asset_exists "$(asset "$APPIMAGE_NAME")"; then FORMAT="appimage"
  else FORMAT="tar"; fi
fi
info "Format: ${FORMAT}"

TMP="$(mktemp -d "${TMPDIR:-/tmp}/lemonit-install.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

download_verified() { # download_verified <filename>
  local file="$1"
  info "Downloading ${file}…"
  fetch "$(asset "$file")" "${TMP}/${file}" || die "Download failed: $(asset "$file")"
  if [ "$VERIFY" -eq 1 ] && have sha256sum; then
    if fetch "$(asset SHA256SUMS.txt)" "${TMP}/SHA256SUMS.txt" 2>/dev/null; then
      local want got
      want="$(grep " ${file}\$" "${TMP}/SHA256SUMS.txt" | awk '{print $1}' | head -1)"
      if [ -n "$want" ]; then
        got="$(sha256sum "${TMP}/${file}" | awk '{print $1}')"
        [ "$want" = "$got" ] || die "Checksum mismatch for ${file} — download corrupted or tampered with."
        info "SHA-256 verified."
      else
        warn "No checksum listed for ${file}; skipping verification."
      fi
    else
      warn "SHA256SUMS.txt unavailable; skipping verification."
    fi
  fi
}

install_desktop_entry() { # install_desktop_entry <exec> <icon-file>
  mkdir -p "$DESKTOP_DIR" "$ICON_DIR"
  if [ -f "$2" ]; then cp "$2" "$ICON_DIR/lemonit.png"; fi
  cat > "$DESKTOP_DIR/lemonit.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Lemonit
Comment=Free local-first video & photo editor with on-device AI
Exec="$1" %U
Icon=lemonit
Terminal=false
Categories=AudioVideo;Video;AudioVideoEditing;Graphics;
StartupWMClass=Lemonit
EOF
  chmod +x "$DESKTOP_DIR/lemonit.desktop"
  have update-desktop-database && update-desktop-database "$DESKTOP_DIR" 2>/dev/null || true
}

# Electron's sandbox helper needs to be setuid root. In a home-directory install
# we cannot do that, so the launcher falls back to --no-sandbox rather than
# refusing to start (system packages set it up properly in postinst).
write_launcher() { # write_launcher <target-exe>
  mkdir -p "$BIN_DIR"
  cat > "$BIN_DIR/lemonit" <<EOF
#!/bin/sh
APP="$1"
if [ -u "\$(dirname "\$APP")/chrome-sandbox" ]; then
  exec "\$APP" "\$@"
else
  exec "\$APP" --no-sandbox "\$@"
fi
EOF
  chmod +x "$BIN_DIR/lemonit"
}

warn_path() {
  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *) warn "${BIN_DIR} is not on your PATH. Add this to your shell profile:"
       printf '      export PATH="%s:$PATH"\n' "$BIN_DIR" ;;
  esac
}

# ------------------------------------------------------------------ install
case "$FORMAT" in
  deb)
    download_verified "$DEB_NAME"
    confirm "Install ${DEB_NAME} system-wide?"
    if have apt; then ${SUDO:+$SUDO} apt install -y "${TMP}/${DEB_NAME}"
    else
      ${SUDO:+$SUDO} dpkg -i "${TMP}/${DEB_NAME}" || ${SUDO:+$SUDO} apt-get -f install -y
    fi
    ;;
  rpm)
    download_verified "$RPM_NAME"
    confirm "Install ${RPM_NAME} system-wide?"
    if have dnf; then ${SUDO:+$SUDO} dnf install -y "${TMP}/${RPM_NAME}"
    elif have zypper; then ${SUDO:+$SUDO} zypper --non-interactive install --allow-unsigned-rpm "${TMP}/${RPM_NAME}"
    else ${SUDO:+$SUDO} rpm -Uvh --replacepkgs "${TMP}/${RPM_NAME}"; fi
    ;;
  appimage)
    download_verified "$APPIMAGE_NAME"
    mkdir -p "$BIN_DIR"
    APPIMAGE="${BIN_DIR}/Lemonit-${VER}.AppImage"
    cp "${TMP}/${APPIMAGE_NAME}" "$APPIMAGE"
    chmod +x "$APPIMAGE"
    write_launcher "$APPIMAGE"
    # Pull the icon out of the AppImage itself (no FUSE needed).
    ( cd "$TMP" && "$APPIMAGE" --appimage-extract lemonit.png >/dev/null 2>&1 ) || true
    install_desktop_entry "$APPIMAGE" "${TMP}/squashfs-root/lemonit.png"
    warn_path
    ;;
  tar)
    mkdir -p "$PREFIX/share"
    if asset_exists "$(asset "$TAR_NAME")"; then
      download_verified "$TAR_NAME"
      rm -rf "$APP_DIR"
      tar -xzf "${TMP}/${TAR_NAME}" -C "$TMP"
      mv "${TMP}/Lemonit-linux-${ARCH}" "$APP_DIR"
    else
      have unzip || die "Need 'unzip' to install the .zip fallback (or install the AppImage instead)."
      download_verified "$ZIP_NAME"
      rm -rf "$APP_DIR"
      unzip -q "${TMP}/${ZIP_NAME}" -d "$TMP"
      mv "${TMP}/Lemonit-linux-${ARCH}" "$APP_DIR"
    fi
    chmod +x "$APP_DIR/Lemonit"
    write_launcher "$APP_DIR/Lemonit"
    install_desktop_entry "$APP_DIR/Lemonit" "$APP_DIR/resources/app/dist/icons/icon-512.png"
    warn_path
    ;;
  *) die "Unknown format: $FORMAT (use deb, rpm, appimage or tar)" ;;
esac

echo
bold "Lemonit ${VERSION} installed."
if [ "$FORMAT" = "deb" ] || [ "$FORMAT" = "rpm" ]; then
  info "Launch it from your app menu, or run: lemonit"
else
  info "Launch it from your app menu, or run: ${BIN_DIR}/lemonit"
fi
info "Everything runs locally — no account, no uploads, works offline."
info "Uninstall with: ./install.sh --uninstall"
