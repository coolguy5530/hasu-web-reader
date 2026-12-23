#!/usr/bin/env bash
# Land a change to the beta: a PR (or branch) made off `beta` goes into the slices that own its files
# (services/beta/owners.py), then the beta is rebuilt (docs/beta.md, "Working on the lane").
#
#   services/beta/land.sh <PR number>        a PR with base `beta`: landed, commented on and closed
#   services/beta/land.sh <branch>           a pushed branch made off `beta`
#   services/beta/land.sh ... --no-rebuild   land only (run services/beta/rebuild.sh later)
#
# The change is the diff from where it left `beta` to its head, applied file by file onto each owner's
# beta-slice/<name> with a 3-way merge. A file whose slice changed under it in the same place stops the landing (no slice
# is pushed until every part applies): bring the PR up to date with origin/beta and land it again. The asset version
# tables are left out: rebuild.sh regenerates them.
set -euo pipefail

die() { echo "land.sh: $*" >&2; exit 1; }
[ $# -ge 1 ] || die "usage: land.sh <PR number | branch> [--no-rebuild]"
TARGET="$1"
REBUILD=1
[ "${2:-}" = "--no-rebuild" ] && REBUILD=0
REPO="$(git rev-parse --show-toplevel)"
WORK="$HOME/.cache/hasu-web-reader/beta-land"
cd "$REPO"
git fetch -q origin

PR=""
if [[ "$TARGET" =~ ^[0-9]+$ ]]; then
  PR="$TARGET"
  read -r base_ref head_ref < <(gh pr view "$PR" --json baseRefName,headRefName --jq '"\(.baseRefName) \(.headRefName)"')
  [ "$base_ref" = "beta" ] || die "PR #$PR's base is $base_ref, not beta"
  TITLE="$(gh pr view "$PR" --json title --jq .title) (#$PR)"
  HEAD="origin/$head_ref"
else
  HEAD="origin/$TARGET"
  TITLE="$(git log -1 --format=%s "$HEAD")"
fi
git rev-parse -q --verify "$HEAD" >/dev/null || die "no $HEAD (push it first)"
BASE="$(git merge-base origin/beta "$HEAD")"
[ "$BASE" != "$(git rev-parse "$HEAD")" ] || die "$HEAD has nothing beyond beta"

# the files by owner, one list per slice (macOS's bash 3.2 has no associative arrays)
LISTS="$(mktemp -d)"
trap 'rm -rf "$LISTS"' EXIT
git diff --name-only --no-renames "$BASE" "$HEAD" | xargs python3 services/beta/owners.py | while IFS=$'\t' read -r owner path; do
  [ "$owner" = "generated" ] || echo "$path" >> "$LISTS/$owner"
done
# docs are main's: they don't land in a slice
if [ -f "$LISTS/main" ]; then
  echo "land.sh: these are main's (docs): open them on main as their own PR, docs-only can go straight there:" >&2
  sed 's/^/  /' "$LISTS/main" >&2
  rm "$LISTS/main"
fi
OWNERS="$(ls "$LISTS")"
[ -n "$OWNERS" ] || die "nothing to land (only generated files changed)"

# apply each part in a work tree of its slice; push only once all have applied
mkdir -p "$WORK"
landed=()
for owner in $OWNERS; do
  dir="$WORK/$owner"
  [ -d "$dir" ] || git worktree add -q --detach "$dir" "origin/beta-slice/$owner" 2>/dev/null \
    || die "no branch origin/beta-slice/$owner: add the slice (services/beta/slices.txt, owners.py) first"
  (
    cd "$dir"
    git merge --abort >/dev/null 2>&1 || true
    git checkout -q --detach "origin/beta-slice/$owner"
    git reset -q --hard "origin/beta-slice/$owner"
    xargs git -C "$REPO" diff --binary --no-renames "$BASE" "$HEAD" -- < "$LISTS/$owner" \
      | git apply -3 --index --whitespace=nowarn || exit 1
    git commit -q -m "$TITLE" -m "Landed from $HEAD by services/beta/land.sh: this slice's part ($owner)."
  ) || die "$TITLE doesn't apply to beta-slice/$owner: bring it up to date with origin/beta and land it again"
  landed+=("$owner")
done
for owner in "${landed[@]}"; do
  git -C "$WORK/$owner" push -q origin "HEAD:beta-slice/$owner"
  echo "landed in beta-slice/$owner: $(git -C "$WORK/$owner" rev-parse --short HEAD)"
done

if [ -n "$PR" ]; then
  gh pr comment "$PR" --body "Landed by services/beta/land.sh in: $(printf 'beta-slice/%s ' "${landed[@]}"). The beta is rebuilt from main and the slices (docs/beta.md)." >/dev/null
  gh pr close "$PR" >/dev/null
fi
[ "$REBUILD" = 1 ] && exec services/beta/rebuild.sh
