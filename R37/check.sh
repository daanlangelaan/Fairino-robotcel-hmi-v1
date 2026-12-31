#!/bin/bash
set -eu
cd "$(dirname "$0")"
exec bwrap --unshare-all --die-with-parent --new-session --clearenv --setenv PATH /usr/bin:/bin --setenv HOME /tmp --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 --tmpfs /etc --ro-bind /etc/ld.so.cache /etc/ld.so.cache --tmpfs /tmp --dev /dev --proc /proc --ro-bind "$PWD" /work --chdir /work node --test "$@"
