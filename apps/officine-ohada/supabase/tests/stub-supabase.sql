-- Imitation minimale de Supabase pour tester la migration sur un PostgreSQL nu.
-- Ne sert qu'aux tests : sur Supabase, ces objets existent déjà.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
end
$$;

create schema auth;

create table auth.users (
  id uuid primary key,
  email text
);

-- Comme Supabase : l'identifiant de l'utilisateur vient du jeton (claim « sub »).
create function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;

-- Droits par défaut de Supabase sur le schéma public : tout est accordé,
-- la protection repose sur la RLS et sur ce que la migration retire.
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
