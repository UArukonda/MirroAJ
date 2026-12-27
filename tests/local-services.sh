#!/usr/bin/env bash
set -euo pipefail
root=$(mktemp -d /tmp/mirro-check.XXXXXXXX)
export PGDATA="$root/pg"
port(){ node -e 'const s=require("net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
pgport=$(port)
initdb --auth=trust --no-locale -E UTF8 -U mirro >/dev/null
pg_ctl -o "-p $pgport -k $root -h 127.0.0.1" -l "$root/pg.log" -w start
cleanup(){
 if [[ -n "${redis_pid:-}" ]]; then kill "$redis_pid" || true; fi
 pg_ctl -m fast -w stop
}
trap cleanup EXIT
redisport=$(port)
redis-server --bind 127.0.0.1 --port "$redisport" --dir "$root" --save "" >"$root/redis.log" 2>&1 &
redis_pid=$!
export DATABASE_URL="postgres://mirro@127.0.0.1:$pgport/postgres"
export REDIS_URL="redis://127.0.0.1:$redisport"
node tests/replicas.mjs
