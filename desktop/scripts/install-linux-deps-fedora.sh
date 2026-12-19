#!/usr/bin/env bash
set -euo pipefail

if ! command -v dnf >/dev/null 2>&1; then
  echo "This helper currently supports Fedora and Enterprise Linux 10 systems with dnf." >&2
  exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
  SUDO=()
elif command -v sudo >/dev/null 2>&1; then
  SUDO=(sudo)
else
  echo "sudo is required when not running as root." >&2
  exit 1
fi

# EXTERNAL(Enterprise Linux): Enterprise Linux 10 ships webkit2gtk4.1-devel only in EPEL 10
# (absent from base repos and EPEL 9) and places some -devel dependencies in CRB, unlike Fedora.
distro=""
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  . /etc/os-release
  # shellcheck disable=SC2086
  for token in ${ID:-} ${ID_LIKE:-}; do
    case "$token" in
      rhel|centos|rocky|almalinux|ol|circle) distro="${ID:-}" ;;
    esac
  done
fi
if [ -n "$distro" ]; then
  major="${VERSION_ID%%.*}"
  if [ "${PLATFORM_ID:-}" != "platform:el10" ] && [ "${major:-}" != "10" ]; then
    echo "Only Fedora and Enterprise Linux 10 are supported (found ${PRETTY_NAME:-unknown})." >&2
    exit 1
  fi
  # EXTERNAL(Bash): Bash 3 with set -u (nounset) treats expanding an empty array as an unbound
  # variable error, requiring ${arr[@]+"${arr[@]}"}.
  case "$distro" in
    rhel)
      # EXTERNAL(RHEL): On RHEL, epel-release is absent from BaseOS/AppStream and CRB is enabled
      # via subscription-manager (with a -rhui-rpms variant on RHUI cloud images).
      arch="$(uname -m)"
      if command -v subscription-manager >/dev/null 2>&1; then
        "${SUDO[@]+"${SUDO[@]}"}" subscription-manager repos --enable "codeready-builder-for-rhel-10-${arch}-rpms" || \
        "${SUDO[@]+"${SUDO[@]}"}" subscription-manager repos --enable "codeready-builder-for-rhel-10-${arch}-rhui-rpms"
      fi
      "${SUDO[@]+"${SUDO[@]}"}" dnf install -y https://dl.fedoraproject.org/pub/epel/epel-release-latest-10.noarch.rpm
      ;;
    ol)
      "${SUDO[@]+"${SUDO[@]}"}" dnf install -y oracle-epel-release-el10 dnf-plugins-core
      "${SUDO[@]+"${SUDO[@]}"}" dnf config-manager --set-enabled ol10_codeready_builder ol10_developer_EPEL
      ;;
    rocky|almalinux|centos|circle)
      # EXTERNAL(Enterprise Linux / dnf): Minimal Enterprise Linux images lack dnf-plugins-core
      # (for dnf config-manager) and the crb helper until epel-release and dnf-plugins-core are
      # installed.
      "${SUDO[@]+"${SUDO[@]}"}" dnf install -y epel-release dnf-plugins-core
      if command -v crb >/dev/null 2>&1; then
        "${SUDO[@]+"${SUDO[@]}"}" crb enable
      else
        "${SUDO[@]+"${SUDO[@]}"}" dnf config-manager --set-enabled crb
      fi
      ;;
  esac
fi

# EXTERNAL(Tauri / EPEL 10): libxdo is not packaged in EPEL 10 and is only needed for Tauri's
# opt-in linux-libxdo feature; the line also relies on Bash 3's nounset-safe empty-array
# expansion.
"${SUDO[@]+"${SUDO[@]}"}" dnf install -y \
  gcc \
  gcc-c++ \
  make \
  curl \
  wget \
  file \
  gtk3-devel \
  webkit2gtk4.1-devel \
  javascriptcoregtk4.1-devel \
  libsoup3-devel \
  openssl-devel \
  librsvg2-devel \
  libappindicator-gtk3-devel \
  patchelf \
  rpm-build
