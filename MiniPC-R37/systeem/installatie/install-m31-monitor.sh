#!/bin/sh
# Install only the read-only, independent M31 monitor. Never restarts fairino-hmi.
set -eu
cd "$(dirname "$0")/.."
dest=/opt/fairino-m31-monitor
unit=fairino-m31-monitor.service
if [ "$(id -u)" -ne 0 ]; then
  echo "Run the monitor installer as root." >&2
  exit 1
fi
if [ ! -s /etc/fairino-m31-monitor.env ]; then
  echo "Check the M31 address and identity first." >&2
  exit 1
fi
install -d -m 0755 "$dest"
for asset in io-monitor.mjs io.html styles.css io-view.mjs io-channels.mjs m31-map.generated.mjs modbus-client.mjs m31-reader.mjs fairino-rpc.mjs remote-io-status.mjs
do
  install -m 0644 "hmi/$asset" "$dest/$asset"
done
install -m 0644 "deploy/systemd/$unit" "/etc/systemd/system/$unit"
systemctl daemon-reload
systemctl enable "$unit"
systemctl restart "$unit"
