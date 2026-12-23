#!/usr/bin/env bash
# Checks that what is published is the committed files of site/ and nothing else.
#
#   check-published.sh           checks the committed files
#   check-published.sh FILE.tar  also checks that the archive holds exactly those files
set -euo pipefail

cd "$(dirname "$0")/.."

fail() {
  echo "::error::$1"
  exit 1
}

committed=$(git ls-files -- site | sed 's|^site/||' | LC_ALL=C sort)
grep -qx 'index.html' <<< "$committed" || fail 'site/index.html is missing.'

# A link could bring in a file from outside site/.
links=$(git ls-files --stage -- site | grep -v '^100' || true)
[ -z "$links" ] || fail "site/ may only hold ordinary files, not links: $links"

# Extend this list on purpose, not by accident.
others=$(grep -vE '^(index\.html|style\.css|entry\.css|answer\.css|icon\.svg|js/([a-z0-9-]+/)*[a-z0-9-]+\.js|fonts/([a-z0-9-]+\.woff2|OFL\.txt))$' <<< "$committed" || true)
[ -z "$others" ] || fail "These files are not expected in site/: $others"

if [ $# -gt 0 ]; then
  packed=$(tar -tf "$1" | sed 's|^\./||' | grep -v -e '/$' -e '^$' | LC_ALL=C sort)
  if ! diff <(echo "$committed") <(echo "$packed"); then
    fail 'The archive is not the same as the committed files of site/. Lines with > are extra, and lines with < are missing.'
  fi
fi

echo "Only site files: $(wc -l <<< "$committed") files."
