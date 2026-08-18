#!/bin/sh
set -eu

project_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
version=$(node -e "const m=require(process.argv[1]); process.stdout.write(m.version)" "$project_root/manifest.json")
package_name="AI书签-v$version"
release_dir="$project_root/release"
staging_root=$(mktemp -d "${TMPDIR:-/tmp}/ai-bookmarks-release.XXXXXX")
staging_dir="$staging_root/$package_name"

cleanup() {
  rm -rf "$staging_root"
}
trap cleanup EXIT INT TERM

mkdir -p "$staging_dir/icons" "$release_dir"

for file in \
  manifest.json popup.html background.js shared.js \
  bookmark-manager.js bookmark-manager.css bookmark-tooltip.css bookmark-context-menu.css \
  options.html options.js options.css \
  README.md INSTALLATION.md PRIVACY.md LICENSE.txt CHANGELOG.md
do
  cp "$project_root/$file" "$staging_dir/$file"
done

for file in "$project_root"/icons/*
do
  cp "$file" "$staging_dir/icons/"
done

archive="$release_dir/$package_name.zip"
rm -f "$archive" "$archive.sha256"
(cd "$staging_dir" && zip -q -r "$archive" .)
shasum -a 256 "$archive" > "$archive.sha256"

printf '%s\n' "$archive"
printf '%s\n' "$archive.sha256"
