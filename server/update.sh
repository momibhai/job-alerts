#!/bin/bash
# Takes new code from GitHub. Runs every 5 min as user jobwatch; job_watcher.js restarts itself when the file changes.
set -euo pipefail
cd /opt/job-watcher
url=https://raw.githubusercontent.com/momibhai/job-alerts/main/server/job_watcher.js
curl -fsS --max-time 30 "$url" -o .new.js
cmp -s .new.js job_watcher.js && { rm -f .new.js; exit 0; }
node --check .new.js
grep -q 'function judgePost' .new.js
cp job_watcher.js previous.js
mv .new.js job_watcher.js
echo "new code from GitHub installed"
