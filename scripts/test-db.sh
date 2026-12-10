#!/usr/bin/env bash
# Corre las migraciones y las pruebas de seguridad en un Postgres de prueba (crea y pisa la base "sazona_test").
# Usa las variables estándar de Postgres: PGHOST, PGPORT, PGUSER, PGPASSWORD.
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres npm run test:db
set -uo pipefail
psql -d postgres -v ON_ERROR_STOP=1 -q -c "drop database if exists sazona_test" -c "create database sazona_test" || exit 1
for f in supabase/tests/supabase_stub.sql supabase/migrations/001_init.sql supabase/migrations/002_seguridad.sql supabase/migrations/003_operacion.sql supabase/migrations/004_servicio.sql supabase/migrations/005_modelos_3d.sql supabase/migrations/006_cobro_club.sql supabase/migrations/007_search_path.sql supabase/migrations/008_grants_api.sql supabase/seed.sql supabase/tests/seguridad.sql supabase/tests/operacion.sql supabase/tests/servicio.sql supabase/tests/modelos3d.sql supabase/tests/cobro_club.sql; do
  echo "→ $f"
  out=$(psql -d sazona_test -v ON_ERROR_STOP=1 -q -f "$f" 2>&1) || { echo "$out"; echo "FALLÓ: $f"; exit 1; }
  echo "$out" | grep -E "OK:|FALLA" || true
done

bash "$(dirname "$0")/test-concurrency.sh" || exit 1
