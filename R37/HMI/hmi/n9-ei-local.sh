#!/bin/sh
# Local operator console only. No control request or service operation here.
set -eu
[ "$#" -eq 0 ] && [ -t 0 ] && [ -t 1 ] && [ -t 2 ] || exit 2
[ "$0" = /opt/fairino-robotcel-hmi/hmi/n9-ei-local.sh ] || exit 2
umask 077
exec 9>>/run/fairino-hmi-update.lock
/usr/bin/flock -n 9 || { printf '%s\n' 'Het lokale bedienvenster of onderhoud aan de HMI is al actief.'; exit 2; }
exec /usr/bin/node /opt/fairino-robotcel-hmi/hmi/n9-ei-consent.mjs
