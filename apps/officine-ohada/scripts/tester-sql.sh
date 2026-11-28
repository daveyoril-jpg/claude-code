#!/usr/bin/env bash
# Teste la migration Supabase sur le PostgreSQL 16 local, dans une base jetable.
set -euo pipefail

racine="$(cd "$(dirname "$0")/.." && pwd)"
base="officine_test_$$"

# psql en super-utilisateur postgres (authentification « peer » par le socket local).
if [ "$(id -u)" -eq 0 ]; then
  psql_pg() { su postgres -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
elif [ "$(id -un)" = postgres ]; then
  psql_pg() { bash -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
else
  psql_pg() { PGUSER="${PGUSER:-postgres}" bash -c "psql -X -q -v ON_ERROR_STOP=1 $*"; }
fi

# Démarre le cluster local s'il est arrêté.
if command -v pg_lsclusters >/dev/null 2>&1 && pg_lsclusters 16 main 2>/dev/null | grep -q down; then
  if [ "$(id -u)" -eq 0 ]; then
    pg_ctlcluster 16 main start
  else
    pg_ctlcluster 16 main start || sudo pg_ctlcluster 16 main start
  fi
fi

supprimer_base() { psql_pg "-d postgres -c 'drop database if exists $base with (force)'"; }
trap supprimer_base EXIT

psql_pg "-d postgres -c 'create database $base'"
# Les fichiers passent par l'entrée standard : l'utilisateur postgres n'a pas à lire le dépôt.
psql_pg "-d $base" < "$racine/supabase/tests/stub-supabase.sql"
psql_pg "-d $base" < "$racine/supabase/migrations/0001_officine.sql"
psql_pg "-d $base" < "$racine/supabase/tests/rls.test.sql"
