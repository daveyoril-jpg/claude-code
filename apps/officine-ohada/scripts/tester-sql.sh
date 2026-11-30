#!/usr/bin/env bash
# Teste les migrations Supabase sur le PostgreSQL 16 local, dans une base jetable.
set -euo pipefail

racine="$(cd "$(dirname "$0")/.." && pwd)"
base="officine_test_$$"
options_psql=(-X -q -v ON_ERROR_STOP=1)

# psql en super-utilisateur postgres (authentification « peer » par le socket local).
# Les arguments passent tels quels, jamais par une chaîne interprétée par un shell.
psql_pg() {
  if [ "$(id -u)" -eq 0 ]; then
    runuser -u postgres -- psql "${options_psql[@]}" "$@"
  elif [ "$(id -un)" = postgres ]; then
    psql "${options_psql[@]}" "$@"
  else
    PGUSER="${PGUSER:-postgres}" psql "${options_psql[@]}" "$@"
  fi
}

# Démarre le cluster local s'il est arrêté.
if command -v pg_lsclusters >/dev/null 2>&1 && pg_lsclusters 16 main 2>/dev/null | grep -q down; then
  if [ "$(id -u)" -eq 0 ]; then
    pg_ctlcluster 16 main start
  else
    pg_ctlcluster 16 main start || sudo pg_ctlcluster 16 main start
  fi
fi

supprimer_base() { psql_pg -d postgres -c "drop database if exists \"$base\" with (force)"; }
trap supprimer_base EXIT

psql_pg -d postgres -c "create database \"$base\""
# Les fichiers passent par l'entrée standard : l'utilisateur postgres n'a pas à lire le dépôt.
psql_pg -d "$base" < "$racine/supabase/tests/stub-supabase.sql"
psql_pg -d "$base" < "$racine/supabase/migrations/0001_officine.sql"
psql_pg -d "$base" < "$racine/supabase/migrations/0002_immobilisations.sql"
psql_pg -d "$base" < "$racine/supabase/migrations/0003_cloture.sql"
psql_pg -d "$base" < "$racine/supabase/tests/rls.test.sql"
psql_pg -d "$base" < "$racine/supabase/tests/cloture.test.sql"
