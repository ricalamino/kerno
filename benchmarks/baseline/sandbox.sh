#!/bin/bash
# Runs a command so that it sees the app but not this repository, the home directory or any other project.
# Usage: unshare --mount --pid --fork --mount-proc --kill-child sandbox.sh <app> <node dir> <claude> <credentials> <command...>
# Needs root. It guards against an agent finding the answers by accident, not against a hostile one: the network is shared.
set -euo pipefail
app=$1 node=$2 claude=$3 credentials=$4
shift 4

resolv=$(readlink -f /etc/resolv.conf)
nameservers=$(cat "$resolv")
mount --make-rprivate /
mount -t tmpfs -o size=64m tmpfs /mnt
mkdir /mnt/app /mnt/node
touch /mnt/claude /mnt/credentials
mount --bind "$app" /mnt/app
mount --bind "$node" /mnt/node
mount --bind "$claude" /mnt/claude
mount --bind "$credentials" /mnt/credentials

for dir in /root /home /run /tmp; do mount -t tmpfs -o size=1g tmpfs "$dir"; done
chmod 1777 /tmp
mkdir -p "$(dirname "$resolv")" /root/app /root/.claude
[ -e "$resolv" ] || echo "$nameservers" > "$resolv"
touch /root/.claude/.credentials.json
mount --bind /mnt/app /root/app
mount --bind /mnt/credentials /root/.claude/.credentials.json
for path in / /mnt/node /mnt/claude /root/.claude/.credentials.json /mnt/credentials; do mount -o remount,bind,ro "$path"; done

cd /root/app
exec "$@"
