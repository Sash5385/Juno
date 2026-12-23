#!/usr/bin/env bash
# Яку гілку ІНШОГО репо (адмінка ↔ клієнт) брати для спільного e2e: ту, де src/version.js такий самий, як тут
# (обидва репо піднімають версію разом перед кожним push). Порядок кандидатів: та сама гілка → main →
# найсвіжіші гілки; перша з тією ж версією. Немає збігу — та сама гілка (якщо є), інакше main.
# Так зміни в обох репо тестуються разом і в робочій гілці, і на main, незалежно від порядку push.
# Використання: BRANCH=<гілка> bash .github/pick-other-ref.sh <url іншого репо>  → ref=<гілка> у $GITHUB_OUTPUT
set -u
url="$1"; branch="${BRANCH:-}"
out="${GITHUB_OUTPUT:-/dev/stdout}"
ver() { grep -o '"v[0-9.]*"' | head -1; }
mine=$(ver < src/version.js)
tmp=$(mktemp -d)
auth=()
# Приватне репо: токен передаємо заголовком (не в URL), щоб він не потрапив у лог чи .git/config
[ -n "${TOKEN:-}" ] && auth=(-c "http.extraHeader=Authorization: Basic $(printf 'x-access-token:%s' "$TOKEN" | base64 -w0)")
if ! git "${auth[@]}" clone -q --filter=blob:none --no-checkout "$url" "$tmp" 2>/dev/null; then
  echo "Інше репо: main (не вдалося склонувати)" >&2; echo "ref=main" >> "$out"; exit 0
fi
cd "$tmp"
has() { git rev-parse -q --verify "refs/remotes/origin/$1" >/dev/null; }
cands=""
[ -n "$branch" ] && has "$branch" && cands="$branch"
cands="$cands main $(git for-each-ref --sort=-committerdate --format='%(refname:lstrip=3)' refs/remotes/origin | grep -vx -e HEAD -e main | head -30)"
pick=""; why=""
for r in $cands; do
  if [ "$(git show "origin/$r:src/version.js" 2>/dev/null | ver)" = "$mine" ]; then pick="$r"; why="та сама версія $mine"; break; fi
done
if [ -z "$pick" ]; then
  if [ -n "$branch" ] && [ "$branch" != main ] && has "$branch"; then pick="$branch"; why="версії $mine немає — та сама гілка"; else pick=main; why="версії $mine немає"; fi
fi
echo "Інше репо: $pick ($why)" >&2
echo "ref=$pick" >> "$out"
