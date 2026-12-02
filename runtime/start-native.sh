#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
control=9090
core=
service=

cleanup() {
    [ -z "$service" ] || kill "$service" 2>/dev/null || :
    [ -z "$core" ] || kill "$core" 2>/dev/null || :
    [ -z "$service" ] || wait "$service" 2>/dev/null || :
    [ -z "$core" ] || wait "$core" 2>/dev/null || :
}
trap cleanup EXIT
trap 'exit 0' INT TERM HUP

case "${1:-uplink}" in
    uplink) node ./mgu-uplink.js & core=$! ;;
    local) sh ./clash-mgu.sh start & core=$! ;;
    *) printf 'Usage: sh start-native.sh [uplink|local]\n' >&2; exit 2 ;;
esac

for second in $(seq 1 24); do
    kill -0 "$core" 2>/dev/null || exit 1
    status=$(curl -sS --max-time 1 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$control/version" 2>/dev/null || :)
    if [ "$status" = 401 ]; then
        node ./service/server.js & service=$!
        while kill -0 "$core" 2>/dev/null && kill -0 "$service" 2>/dev/null; do sleep 1; done
        exit 1
    fi
    sleep 1
done
printf 'Mihomo did not become ready\n' >&2
exit 1
