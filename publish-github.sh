#!/usr/bin/env bash
# One-time (or first push) helper: publish this folder to GitHub over SSH.
# Prereqs: empty repo at git@github.com:Katazui/ER-Markdown-Notes-.git (or allow force-push),
#          SSH key added to GitHub.

set -euo pipefail
cd "$(dirname "$0")"

REMOTE="git@github.com:Katazui/ER-Markdown-Notes-.git"

if [[ ! -d .git ]]; then
  git init
fi

git add -A
if git diff --cached --quiet; then
  echo "Nothing to commit (working tree clean after add)."
else
  git commit -m "Initial commit: Markdown Notes (Even Hub)"
fi

git branch -M main

if git remote get-url origin &>/dev/null; then
  git remote set-url origin "$REMOTE"
else
  git remote add origin "$REMOTE"
fi

echo "Pushing to $REMOTE ..."
git push -u origin main
