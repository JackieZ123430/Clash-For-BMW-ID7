#!/bin/sh
set -eu
umask 077

root=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
data="$root/state"

case "${1:-}" in
    start|check|secret) ;;
    *) printf 'Usage: sh clash-mgu.sh {start|check|secret}\n' >&2; exit 2 ;;
esac

mkdir -p "$data"
chmod 700 "$data"
config="$data/config.yaml"
if [ ! -s "$config" ]; then
    temp=$(mktemp "$data/config.XXXXXX")
    trap 'rm -f "$temp"' EXIT HUP INT TERM
    dd if=/dev/urandom of="$temp" bs=32 count=1 2>/dev/null
    [ "$(wc -c < "$temp")" -eq 32 ] || exit 1
    digest=$(sha256sum "$temp")
    secret=${digest%% *}
    sed "s/@SECRET@/$secret/" "$root/default.yaml" > "$temp"
    if ! ln "$temp" "$config" && [ ! -s "$config" ]; then
        exit 1
    fi
    rm -f "$temp"
    trap - EXIT HUP INT TERM
fi

case "$1" in
    secret) sed -n "s/^secret: '\(.*\)'$/\1/p" "$config" ;;
    check) exec "$root/mihomo" -d "$data" -f "$config" -t ;;
    start) exec "$root/mihomo" -d "$data" -f "$config" ;;
esac
