#!/usr/bin/env bash
# Called over SSH by the GitHub-hosted runner, as the timely user.
set -euo pipefail
app_root=${TIMELY_ROOT:-/var/www/timely}
release_id=${1:?Pass the release ID}
[[ $release_id =~ ^[a-f0-9]{40}-[0-9]+-[0-9]+$ ]] || { echo 'Invalid release ID.' >&2; exit 1; }
release="$app_root/releases/$release_id"
archive="$app_root/incoming/$release_id.tar.gz"
keep_releases=5

healthy() {
  for _ in $(seq 1 20); do
    node -e 'fetch("http://127.0.0.1:3210/healthz").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' && return 0
    sleep 0.5
  done
  return 1
}
point_current_at() {
  ln -s "$1" "$app_root/.current-$release_id"
  mv -Tf "$app_root/.current-$release_id" "$app_root/current"
}

# Serialize all deploys, including manual SSH invocations.
exec 9>"$app_root/.deploy.lock"
flock -x 9
umask 0022
mkdir "$release"
tar --extract --gzip --file "$archive" --directory "$release" --no-same-owner
[[ -s "$release/dist/index.html" && -s "$release/server/index.js" ]]

previous=$(readlink "$app_root/current" || true)
point_current_at "$release"
if ! sudo -n /usr/bin/systemctl restart timely || ! healthy; then
  echo 'New release failed its health check.' >&2
  if [[ -n $previous ]]; then
    point_current_at "$previous"
    sudo -n /usr/bin/systemctl restart timely || true
    echo "Rolled back to $previous" >&2
  fi
  exit 1
fi

rm -f "$archive" "$app_root/incoming/$release_id.sh"
# The droplet's disk is small. The database lives in shared/ and is never pruned.
find "$app_root/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' |
  sort -rn | tail -n +$((keep_releases + 1)) | cut -d' ' -f2- |
  while IFS= read -r old; do
    [[ $old == "$release" || $old == "$previous" ]] || rm -rf -- "$old"
  done
echo "Deployed $release_id"
