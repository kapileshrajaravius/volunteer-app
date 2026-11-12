#!/usr/bin/env bash
# VolunTrack one-shot deploy: commit + push + deploy web to Firebase.
set -euo pipefail
cd "$(cd "$(dirname "$0")" && pwd)"
echo "▶ VolunTrack deploy — $(pwd)"

# 1) Commit anything new and push to GitHub
if [ -n "$(git status --porcelain)" ]; then
  git add -A
  git commit -m "Redesign: Everyday + Departures themes, alert days, calendar export"
  echo "✓ committed"
else
  echo "• nothing new to commit"
fi
git push
echo "✓ pushed to GitHub"

# 2) Deploy the web app to Firebase Hosting
echo "▶ deploying web to Firebase…"
npx --yes firebase-tools deploy --only hosting --project volunteer-app-myimpact
echo "✓ web deployed → https://volunteer-app-myimpact.web.app"

echo ""
echo "Web + GitHub done. Server (Nest) is the last step — see chat."
