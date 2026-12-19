#!/bin/bash
# Installs the job watcher in /opt/job-watcher only. Touches no other service, port, site or database. Installs no system packages.
# Use: bash install.sh files   (files + packages)    bash install.sh start   (after the WhatsApp login)
#      bash install.sh login li|fb   (Ali logs in himself)    bash install.sh part public|all
set -euo pipefail
D=/opt/job-watcher
as() { systemd-run --wait --pipe --quiet -p User=jobwatch -p WorkingDirectory=$D -p MemoryMax=1500M -p CPUQuota=60% -E HOME=$D -E CI=1 bash -c "$1"; }
case "${1:-}" in
files)
  id jobwatch >/dev/null 2>&1 || useradd --system --create-home --home-dir $D --shell /usr/sbin/nologin jobwatch
  mkdir -p $D/leads
  S=$(cd "$(dirname "$0")" && pwd)
  for f in job_watcher.js login-screen.js package.json update.sh job-watcher.service job-watcher-update.service job-watcher-update.timer; do install -m 644 "$S/$f" "$D/$f"; done
  chown -R jobwatch:jobwatch $D; chmod 750 $D
  as 'npm install --omit=dev --no-audit --no-fund 2>&1 | tail -3'
  as 'npx --no-install playwright install --only-shell chromium 2>&1 | tail -2'
  echo "--- missing system libraries (none = good):"
  as 'f=$(find .cache/ms-playwright -type f -name "*headless*shell*" -perm -u+x | head -1); echo "$f"; ldd "$f" | grep "not found" || echo none'
  ;;
start)
  test -d $D/.wa_profile || { echo "WhatsApp login first"; exit 1; }
  cp $D/job-watcher.service $D/job-watcher-update.service $D/job-watcher-update.timer /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now job-watcher.service job-watcher-update.timer
  systemctl --no-pager status job-watcher.service | head -12
  ;;
login) [[ "${2:-}" =~ ^(li|fb)$ ]]; pkill -u jobwatch -f 'login-screen[.]js' || true; sleep 1; as "node login-screen.js $2" ;;
part) [[ "${2:-}" =~ ^(public|all)$ ]]; printf '%s' "$2" > $D/leads/watch_part.txt; chown jobwatch: $D/leads/watch_part.txt; systemctl restart job-watcher; echo "part: $2" ;;
qr) as 'node job_watcher.js qr' ;;
*) echo "files | qr | start"; exit 1 ;;
esac
