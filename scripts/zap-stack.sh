#!/usr/bin/env bash
#
# The Compose stack the ZAP baseline scan runs against (M9-05, ARCHITECTURE §15),
# from an image that is already in the local daemon.
#
#   HELPDOCK_VERSION=ci ./scripts/zap-stack.sh up     # stack on 127.0.0.1:3000
#   ./scripts/zap-stack.sh down
#
# `up` finishes the first-run wizard with one brand, so the scan sees what a
# stranger reaches on a real install — the sign-in page and the api's public
# answers — rather than a wizard nobody leaves open. It then signs in as the
# admin it made and turns the customer portal on, and names the portal's sign-in
# page in `portal_url` for the second scan (printed, and written to
# $GITHUB_OUTPUT when that is set).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
compose_dir="${repo_root}/docker"
env_file="${compose_dir}/.env"
API_URL='http://127.0.0.1:3000'

export HELPDOCK_VERSION="${HELPDOCK_VERSION:-ci}"
compose=(
  docker compose
  --project-name helpdock-zap
  -f "${compose_dir}/docker-compose.yml"
  -f "${compose_dir}/docker-compose.dev.yml"
)

down() {
  "${compose[@]}" logs --no-color --tail 80 api worker || true
  "${compose[@]}" --profile dev down --volumes --remove-orphans || true
  rm -f "${env_file}"
}

up() {
  if [[ -e "${env_file}" ]]; then
    echo "Refusing to overwrite ${env_file}; move it aside first." >&2
    exit 1
  fi

  # shellcheck source=scripts/compose-env.sh
  source "${repo_root}/scripts/compose-env.sh"
  write_compose_env "${env_file}" "zap-$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')"

  "${compose[@]}" --profile dev up -d postgres redis minio minio-bucket api worker

  # shellcheck source=scripts/drill-lib.sh
  source "${repo_root}/scripts/drill-lib.sh"
  trap 'rm -f "${COOKIE_JAR}"' EXIT

  echo 'Waiting for the api to report healthy...'
  wait_healthy api

  local email='zap@helpdock.test' password='a very long zap passphrase'
  run_wizard "${email}" "${password}" 'ZAP Support' 'ZAP'
  sign_in "${email}" "${password}"
  api PUT "/api/brands/${BRAND_ID}/portal-settings" \
    '{"enabled":true,"newCustomers":false,"departmentIds":"all"}' >/dev/null

  local portal_url="${API_URL}/hc/${BRAND_ID}/sign-in"
  curl -sSf -o /dev/null "${portal_url}" || fail 'the customer portal did not come on'
  if [[ -n "${GITHUB_OUTPUT:-}" ]]; then
    echo "portal_url=${portal_url}" >> "${GITHUB_OUTPUT}"
  fi
  echo "The stack is up at ${API_URL}, past the first-run wizard."
  echo "portal_url=${portal_url}"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *)
    echo "usage: $0 up|down" >&2
    exit 64
    ;;
esac
