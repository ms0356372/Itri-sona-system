#!/usr/bin/env bash
set -euo pipefail
workspace=${DI_WORK:?Set DI_WORK to a private temporary directory}
cd "$(dirname "$0")/../.."
workspace=$(realpath -m -- "$workspace")
mkdir -p -- "$workspace"
export DI_KEY_FILE="$workspace/test-api-key"
network=itri-di01-net
pg=itri-di01-postgres
api=itri-di01-postgrest
cleanup() {
  docker rm -f "$api" "${api}-small" "$pg" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -f -- "$DI_KEY_FILE"
}
docker network create "$network" >/dev/null
trap cleanup EXIT
docker run -d --name "$pg" --network "$network" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine -c wal_level=logical -c statement_timeout=45000 >/dev/null
for t in {1..30}; do
  if docker exec "$pg" sh -c 'test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres' >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_local() { docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U postgres "$@"; }
psql_local >/dev/null <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login noinherit;
grant anon, authenticated to authenticator;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}');
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true),''),
    nullif(current_setting('request.jwt.claims', true),'')::jsonb->>'sub')::uuid;
$$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create publication supabase_realtime;
SQL
for migration in supabase/migrations/*.sql; do
  psql_local < "$migration" > /dev/null
done
docker exec "$pg" postgres --version
node -e "const fs=require('node:fs'); const {randomBytes}=require('node:crypto'); fs.writeFileSync(process.argv[1],randomBytes(48).toString('hex'),{mode:0o600})" "$workspace/test-api-key"
export PGRST_JWT_SECRET
PGRST_JWT_SECRET=$(cat "$workspace/test-api-key")
docker run -d --name "$api" --network "$network" -p 127.0.0.1:3197:3000 \
  -e PGRST_DB_URI=postgres://authenticator@itri-di01-postgres:5432/postgres \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_DB_MAX_ROWS=1000 -e PGRST_DB_CONFIG=false -e PGRST_JWT_SECRET \
  postgrest/postgrest:v12.2.12 >/dev/null
docker exec "$api" postgrest --version
for attempt in {1..30}; do
  if curl -fsS http://127.0.0.1:3197/ -o /dev/null 2>/dev/null; then break; fi
  sleep 1
done

psql_local -1 < scripts/data-integrity/seed.sql > /dev/null
psql_local -tAq < scripts/data-integrity/truth.sql > "$workspace/truth.jsonl"
if [[ ${DI_ROOM_RECOVERY_PROFILE:-0} == 1 ]]; then
  idle_session=$(psql_local -tAq -c "select md5('fixture session p200')::uuid")
  DI_REPEATS=3 node scripts/data-integrity/room-recovery-profile.mjs "$idle_session" > "$workspace/room-recovery.jsonl"
fi
# Run both versions against one immutable synthetic dataset before any UI writes.
if [[ -n ${DI_BASE_REPO:-} ]]; then
  DI_TRUTH="$workspace/truth.jsonl" node scripts/data-integrity/benchmark.mjs "$DI_BASE_REPO" base > "$workspace/base.jsonl"
fi
if [[ -n ${DI_BEFORE_REPO:-} ]]; then
  DI_GROUPS=people,queue,exam,sessions,xlsx DI_TRUTH="$workspace/truth.jsonl" \
    node scripts/data-integrity/benchmark.mjs "$DI_BEFORE_REPO" head > "$workspace/before.jsonl"
fi
DI_TRUTH="$workspace/truth.jsonl" node scripts/data-integrity/benchmark.mjs "$PWD" head > "$workspace/head.jsonl"
docker run -d --name "${api}-small" --network "$network" -p 127.0.0.1:3198:3000 \
  -e PGRST_DB_URI=postgres://authenticator@itri-di01-postgres:5432/postgres \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_DB_MAX_ROWS=250 -e PGRST_DB_CONFIG=false -e PGRST_JWT_SECRET \
  postgrest/postgrest:v12.2.12 >/dev/null
for attempt in {1..30}; do
  if curl -fsS http://127.0.0.1:3198/ -o /dev/null 2>/dev/null; then break; fi
  sleep 1
done
DI_API=http://127.0.0.1:3198 DI_REPEATS=1 DI_TRUTH="$workspace/truth.jsonl" \
  node scripts/data-integrity/benchmark.mjs "$PWD" head > "$workspace/limit-250.jsonl"
