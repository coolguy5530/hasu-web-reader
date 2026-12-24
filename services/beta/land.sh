#!/usr/bin/env bash
# Land a change to the beta: a PR (or branch) made off `beta` goes into the slices that own its files
# (services/beta/owners.py), then the beta is rebuilt (docs/beta.md, "Working on the lane").
#
#   services/beta/land.sh <PR number>        a PR with base `beta`: landed, commented on and closed
#   services/beta/land.sh <branch>           a pushed branch made off `beta`
#   services/beta/land.sh ... --no-rebuild   land only (run services/beta/rebuild.sh later)
#
# The change is the diff from the beta it was made on (the newest rebuild commit in its history: every rebuild makes a
# new `beta`, so the current one isn't its base) to its head, applied file by file onto each owner's beta-slice/<name>
# with a 3-way merge. Nothing is pushed until every part applies, and then all the slices are pushed at once. Docs are
# main's: a change with doc edits stops, to be split into a PR to main first. The asset version tables are left out:
# rebuild.sh regenerates them.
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
# the beta it was made on: the newest rebuild commit it holds (a rebuild's merges and its asset-version commit)
BASE="$(git log -1 --format=%H -E --grep='^(Merge beta-slice/|Asset versions for the beta)' "$HEAD")"
[ -n "$BASE" ] || BASE="$(git merge-base origin/beta "$HEAD")"
[ "$BASE" != "$(git rev-parse "$HEAD")" ] || die "$HEAD has nothing beyond beta"

# main's ownership rules, not this checkout's (this checkout's only until main has them)
OWNERS="$(mktemp -d)"
trap 'rm -rf "$OWNERS"' EXIT
git show origin/main:services/beta/owners.py > "$OWNERS/owners.py" 2>/dev/null || cp services/beta/owners.py "$OWNERS/owners.py"

# the files by owner, one list per slice (macOS's bash 3.2 has no associative arrays)
mkdir "$OWNERS/lists"
git diff --name-only --no-renames "$BASE" "$HEAD" | xargs python3 "$OWNERS/owners.py" | while IFS=$'\t' read -r owner path; do
  [ "$owner" = "generated" ] || echo "$path" >> "$OWNERS/lists/$owner"
done
if [ -f "$OWNERS/lists/main" ]; then
  die "these are main's (docs): move them into a PR to main (docs-only can go straight there), then land the rest:
$(sed 's/^/  /' "$OWNERS/lists/main")"
fi
SLICES="$(ls "$OWNERS/lists")"
[ -n "$SLICES" ] || die "nothing to land (only generated files changed)"

# apply each part in a work tree of its slice
mkdir -p "$WORK"
refspecs=()
landed=()
for owner in $SLICES; do
  dir="$WORK/$owner"
  [ -d "$dir" ] || git worktree add -q --detach "$dir" "origin/beta-slice/$owner" 2>/dev/null \
    || die "no branch origin/beta-slice/$owner: add the slice (services/beta/slices.txt, owners.py) first"
  (
    cd "$dir"
    git merge --abort >/dev/null 2>&1 || true
    git checkout -q --detach "origin/beta-slice/$owner"
    git reset -q --hard "origin/beta-slice/$owner"
    xargs git -C "$REPO" diff --binary --no-renames "$BASE" "$HEAD" -- < "$OWNERS/lists/$owner" \
      | git apply -3 --index --whitespace=nowarn || exit 1
  ) || die "$TITLE doesn't apply to beta-slice/$owner: bring it up to date with origin/beta and land it again"
  # already there (a landing run again after a failed push): nothing to commit for this slice
  if git -C "$dir" diff --cached --quiet; then
    echo "beta-slice/$owner already has its part"
    continue
  fi
  git -C "$dir" commit -q -m "$TITLE" -m "Landed from $HEAD by services/beta/land.sh: this slice's part ($owner)."
  refspecs+=("$(git -C "$dir" rev-parse HEAD):refs/heads/beta-slice/$owner")
  landed+=("$owner")
done

# all the slices at once, or none
if [ ${#refspecs[@]} -gt 0 ]; then
  git push -q --atomic origin "${refspecs[@]}" || die "a slice moved since the fetch: run it again"
  for owner in "${landed[@]}"; do echo "landed in beta-slice/$owner"; done
fi

if [ -n "$PR" ]; then
  gh pr comment "$PR" --body "Landed by services/beta/land.sh in the beta's slices ($(echo $SLICES | sed 's/\([^ ]*\)/beta-slice\/\1/g')); the beta is rebuilt from main and the slices (docs/beta.md)." >/dev/null
  gh pr close "$PR" >/dev/null
fi
if [ "$REBUILD" = 1 ]; then
  exec services/beta/rebuild.sh
fi
