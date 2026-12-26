#!/bin/bash
# Commit semua perubahan lalu push ke GitHub. Railway deploy otomatis setelah push.
set -e
cd "$(dirname "$0")"
MSG="${1:-update $(date '+%d-%m-%Y %H:%M')}"
git add -A
if git diff --cached --quiet; then
  echo "Tidak ada perubahan untuk di-commit."
else
  git commit -m "$MSG"
fi
git pull --no-rebase --no-edit origin main
git push origin main
echo "Selesai. Railway akan deploy otomatis dalam beberapa menit."
