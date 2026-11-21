#!/usr/bin/env bash
# Run once with sudo on the server that already runs Budgety and Wordcord:
#   sudo bash setup-server.sh 'ssh-ed25519 AAAA... timely-github-actions' timely.service
# Safe to re-run: every step checks before it changes anything.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo 'Run with sudo.' >&2; exit 1; }
deploy_key=${1:?Pass the deploy public key (one line, quoted)}
service_file=${2:?Pass the path to timely.service}
[[ $deploy_key =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9._@-]+)?$ ]] || { echo 'Expected a single ssh-ed25519 public key.' >&2; exit 1; }
[[ -s $service_file ]] || { echo "Missing $service_file" >&2; exit 1; }
app_root=/var/www/timely
site=t.0kb.co
caddyfile=/etc/caddy/Caddyfile
sudoers=/etc/sudoers.d/timely-restart

command -v caddy >/dev/null || { echo 'Expected the existing Caddy installation.' >&2; exit 1; }
[[ -x /usr/bin/node ]] || { echo 'Expected Node at /usr/bin/node.' >&2; exit 1; }
if ss -ltn | grep -qE '127\.0\.0\.1:3210\b' && ! systemctl is-active --quiet timely; then
  echo 'Port 3210 is already used by another program.' >&2
  exit 1
fi

# Dedicated user with no password; it only ever logs in with the deploy key.
if ! id timely >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash timely
fi
install -d -o timely -g timely -m 755 "$app_root" "$app_root/releases" "$app_root/incoming"
install -d -o timely -g timely -m 700 "$app_root/shared" /home/timely/.ssh
keys=/home/timely/.ssh/authorized_keys
touch "$keys"
grep -qxF "restrict $deploy_key" "$keys" || printf 'restrict %s\n' "$deploy_key" >> "$keys"
chown timely:timely "$keys"
chmod 600 "$keys"

# The password is typed here, so it never appears in arguments or shell history.
env_file="$app_root/shared/.env"
if [[ -s $env_file ]]; then
  echo "Keeping the existing password in $env_file."
else
  while :; do
    read -rsp 'Choose the Timely password (10+ characters): ' password; echo
    read -rsp 'Type it again: ' again; echo
    [[ $password == "$again" && ${#password} -ge 10 ]] && break
    echo 'The passwords must match and have at least 10 characters.'
  done
  escaped=${password//\\/\\\\}
  escaped=${escaped//\"/\\\"}
  (umask 077; printf 'TIMELY_PASSWORD="%s"\n' "$escaped" > "$env_file")
  chown timely:timely "$env_file"
  unset password again escaped
fi

# Lets the deploy user restart this one service and nothing else.
tmp_sudoers=$(mktemp)
printf 'timely ALL=(root) NOPASSWD: /usr/bin/systemctl restart timely, /usr/bin/systemctl is-active timely\n' > "$tmp_sudoers"
visudo -cf "$tmp_sudoers" >/dev/null
install -o root -g root -m 440 "$tmp_sudoers" "$sudoers"
rm -f "$tmp_sudoers"

# Enabled now, started by the first deploy once a release exists.
install -o root -g root -m 644 "$service_file" /etc/systemd/system/timely.service
systemctl daemon-reload
systemctl enable timely >/dev/null 2>&1

# Append the site beside the existing ones; never touch their blocks.
if grep -qE "^$site[[:space:]]*\{" "$caddyfile"; then
  echo "$site is already in $caddyfile; leaving it alone."
else
  backup="$caddyfile.backup-$(date +%Y%m%d%H%M%S)"
  cp -a "$caddyfile" "$backup"
  cat >> "$caddyfile" <<EOF

$site {
	encode zstd gzip
	header X-Content-Type-Options nosniff
	header Referrer-Policy strict-origin-when-cross-origin
	reverse_proxy 127.0.0.1:3210 {
		header_up X-Real-IP {remote_host}
	}
}
EOF
  if ! caddy validate --config "$caddyfile" --adapter caddyfile >/dev/null 2>&1; then
    cp -a "$backup" "$caddyfile"
    echo "Caddy rejected the new block; restored $backup." >&2
    exit 1
  fi
  systemctl reload caddy
fi
systemctl is-active caddy
echo "Server prepared for $site."
