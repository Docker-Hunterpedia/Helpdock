#!/usr/bin/env bash
# Builds dist/helpdock-<version>.zip, the file a site owner uploads. It publishes
# nothing.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(sed -n 's/^ \* Version: *//p' helpdock.php)
if ! grep -q "^Stable tag: $version\$" readme.txt ||
  ! grep -q "define( 'HELPDOCK_VERSION', '$version' );" helpdock.php; then
  echo "The version in helpdock.php, its constant and readme.txt differ." >&2
  exit 1
fi

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/helpdock" dist
cp -R helpdock.php uninstall.php readme.txt LICENSE includes assets languages "$staging/helpdock/"
find "$staging" -name .DS_Store -delete
rm -f "dist/helpdock-$version.zip"
(cd "$staging" && zip -qr -X "$OLDPWD/dist/helpdock-$version.zip" helpdock)
echo "dist/helpdock-$version.zip"
