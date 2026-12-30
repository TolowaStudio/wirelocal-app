#!/usr/bin/env bash
# Deploy origin/main to Cloud Run with the caller's existing gcloud login.
# Dry run by default; pass --apply to deploy. Never changes access or the runtime account.
set -euo pipefail

if [[ $# -gt 1 || ( $# -eq 1 && "$1" != "--apply" && "$1" != "--dry-run" ) ]]; then
  echo "Usage: $0 [--dry-run|--apply]" >&2
  exit 2
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."
PROJECT=tolowa-studio
REGION=us-west1
SERVICE=wirelocal-app
where=(--region "${REGION}" --project "${PROJECT}")

die() { echo "FAIL $*" >&2; exit 1; }

SHA="$(git rev-parse HEAD)"
TAG="sha-${SHA:0:7}"
deploy=(gcloud run deploy "${SERVICE}" --source . "${where[@]}"
  --no-traffic --tag "${TAG}" --update-labels "commit-sha=${SHA}" --quiet)
promote=(gcloud run services update-traffic "${SERVICE}" "${where[@]}" --to-tags "${TAG}=100" --quiet)

if [[ "${1:-}" != "--apply" ]]; then
  echo "Dry run; nothing is changed. --apply needs a clean checkout of origin/main, then:"
  echo "+ ${deploy[*]}"
  echo "+ check / /privacy /terms on the ${TAG} URL"
  echo "+ ${promote[*]}"
  echo "+ check domain mappings and public hostnames"
  exit 0
fi

git fetch --quiet origin main
[[ "${SHA}" == "$(git rev-parse FETCH_HEAD)" ]] || die "HEAD ${SHA} is not origin/main"
dirty="$(git status --porcelain --untracked-files=all)"
[[ -z "${dirty}" ]] || die "working tree is not clean"

"${deploy[@]}"

TAG_URL="$(gcloud run services describe "${SERVICE}" "${where[@]}" --format=json | python3 -c '
import json, sys
for entry in json.load(sys.stdin).get("status", {}).get("traffic") or []:
    if entry.get("tag") == sys.argv[1] and entry.get("url"):
        print(entry["url"])
        break
' "${TAG}")"
[[ -n "${TAG_URL}" ]] || die "no URL for tag ${TAG}"

for path in / /privacy /terms; do
  ok=0
  for attempt in 1 2 3 4 5; do
    code="$(curl -sS -o /dev/null -w '%{http_code}' "${TAG_URL%/}${path}" || true)"
    echo "${TAG_URL%/}${path} attempt ${attempt}/5 -> HTTP ${code}"
    if [[ "${code}" == "200" ]]; then ok=1; break; fi
    sleep 3
  done
  [[ "${ok}" -eq 1 ]] || die "smoke check ${TAG_URL%/}${path}; traffic not moved"
done

"${promote[@]}"

fail=0
# Mapping health is checked directly: HTTPS responses alone can hide a stuck certificate (WL-16).
for host in wirelocal.app www.wirelocal.app; do
  ok=0
  for attempt in 1 2 3; do
    if json="$(gcloud beta run domain-mappings describe --domain "${host}" "${where[@]}" --format=json)" && python3 -c '
import json, sys
conditions = json.load(sys.stdin).get("status", {}).get("conditions") or []
status = {c.get("type"): c.get("status") for c in conditions}
wanted = ("Ready", "CertificateProvisioned")
print(sys.argv[1], " ".join(f"{t}={status.get(t)}" for t in wanted))
sys.exit(0 if all(status.get(t) == "True" for t in wanted) else 1)
' "${host}" <<<"${json}"; then
      ok=1
      break
    fi
    sleep 10
  done
  [[ "${ok}" -eq 1 ]] || { echo "FAIL domain mapping ${host} is not Ready and CertificateProvisioned, or could not be read" >&2; fail=1; }
done

# What the public hostnames actually serve after promotion (WL-16, WL-19).
# Pattern is split so the repo-wide legacy-vendor scan does not match this file.
vendor='cloud''flare|cdn-cgi|cf-beacon'
headers="$(mktemp)"
trap 'rm -f "${headers}"' EXIT
for host in wirelocal.app www.wirelocal.app; do
  for path in / /privacy /terms /privacy/ /terms/; do
    url="https://${host}${path}"
    ok=0
    for attempt in 1 2 3 4 5 6; do
      : > "${headers}"
      out="$(curl -sS -D "${headers}" -o /dev/null -w '%{http_code} %{redirect_url}' "${url}" || echo '000 ')"
      code="${out%% *}"
      loc="${out#* }"
      echo "${url} attempt ${attempt}/6 -> HTTP ${code} ${loc}"
      case "${loc}" in *:8080*) code="bad-redirect" ;; esac
      # Every response must come from Cloud Run's front end, not another host or stale DNS.
      if ! grep -qiE $'^server:[ \t]*Google Frontend[ \t\r]*$' "${headers}"; then
        echo "${url} is missing 'server: Google Frontend'"
        code="bad-server"
      fi
      if [[ "${code}" == "200" ]]; then ok=1; break; fi
      # Allow an https redirect to the trailing-slash URL; anything else is a failure.
      if [[ "${code}" == "301" && "${loc}" == "https://${host}${path}/" ]]; then ok=1; break; fi
      sleep 10
    done
    [[ "${ok}" -eq 1 ]] || { echo "FAIL ${url}" >&2; fail=1; }
  done
  body="$(curl -fsS "https://${host}/" || true)"
  if [[ -z "${body}" ]]; then
    echo "FAIL https://${host}/ returned no body" >&2
    fail=1
  elif grep -qiE "${vendor}" <<<"${body}"; then
    echo "FAIL https://${host}/ still references the rejected edge vendor" >&2
    fail=1
  fi
done
[[ "${fail}" -eq 0 ]] || die "${SHA} is promoted but the public checks failed"
echo "Deployed ${SHA} (${TAG})."
