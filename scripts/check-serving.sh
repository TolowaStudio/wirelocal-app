#!/usr/bin/env bash
# Serves dist/ with the repo's nginx.conf and checks routes. Needs docker and a built dist/.
set -euo pipefail
cd "$(dirname "$0")/.."
node --test test/custom-404.test.mjs
test -f dist/404.html || { echo "FAIL dist/404.html missing"; exit 1; }
grep -q 'id="cities"' dist/index.html && grep -q 'id="features"' dist/index.html
# Footer anchors must be root-relative so they work from /privacy and /terms.
for f in dist/privacy/index.html dist/terms/index.html; do
  grep -q 'href="/#cities"' "$f" && grep -q 'href="/#features"' "$f" || { echo "FAIL footer anchors in $f"; exit 1; }
done
name=wl-check-$$
docker run -d --rm --name "$name" -p 18080:8080 \
  -v "$PWD/dist:/usr/share/nginx/html:ro" \
  -v "$PWD/nginx.conf:/etc/nginx/conf.d/default.conf:ro" nginx:1.27-alpine >/dev/null
trap 'docker stop "$name" >/dev/null' EXIT
up=0
for i in $(seq 20); do curl -s -o /dev/null localhost:18080/ && { up=1; break; }; sleep 0.5; done
[ "$up" = 1 ] || { echo "FAIL nginx did not start"; exit 1; }
fail=0
for p in /privacy /privacy/ /terms /terms/; do
  h=$(curl -si "localhost:18080$p")
  printf '%s\n' "$h" | sed -n 1p | grep -q 200 && ! echo "$h" | grep -qi '^location:' || { echo "FAIL $p"; fail=1; }
done
h=$(curl -si localhost:18080/nope)
# Match text only the custom page has; nginx's built-in 404 also says "Not Found".
printf '%s\n' "$h" | sed -n 1p | grep -q 404 && printf '%s\n' "$h" | grep -q 'Back to wirelocal.app' || { echo "FAIL /nope custom 404"; fail=1; }
exit $fail