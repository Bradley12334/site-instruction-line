#!/bin/bash
# One line install for a Mac (also updates an existing copy, keeping your .env):
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/Bradley12334/site-instruction-line/main/scripts/mac.sh)"
# Add  _ all  to the end to be asked for every key, not just Anthropic, _ speed  to time it,
# or  _ live  for a real phone call.
set -e
DIR="$HOME/site-instruction-line"
REPO="Bradley12334/site-instruction-line"

major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
if [ "$major" -lt 20 ]; then
  echo "You need Node.js 20 or newer. Opening nodejs.org: install the LTS version, open a new Terminal window, then run this line again."
  command -v open >/dev/null && open https://nodejs.org/en/download
  exit 1
fi

echo "Getting the code into $DIR"
mkdir -p "$DIR"
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/main" | tar -xz -C "$DIR" --strip-components 1
cd "$DIR"
if [ "${1:-talk}" = "all" ]; then
  bash scripts/setup.sh
elif [ "$1" = "live" ]; then
  bash scripts/setup.sh live
  npm run --silent live
else
  bash scripts/setup.sh talk
  npm run --silent "${1:-talk}"
fi
