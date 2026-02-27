#!/bin/zsh
set -euo pipefail

cd /Users/patriciodussel/mission-control

export NODE_ENV=production
export PORT=4000

exec /opt/homebrew/bin/npm run start
