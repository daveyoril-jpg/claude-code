-- Officine OHADA : comptes en ligne, rôles et synchronisation.
--
-- Sécurité : aucune donnée d'une officine n'est lisible ni modifiable par un
-- non-membre. Les clients ne font que lire (RLS) ; toute écriture passe par les
-- fonctions `security definer` ci-dessous, qui vérifient l'appartenance et le
-- rôle. Erreurs levées (préfixe du message) : acces_refuse, role_insuffisant,
-- periode_cloturee, invitation_invalide, changement_invalide.
-- Dans ces fonctions, les fonctions système sont qualifiées (pg_catalog.).
-- Les fonctions security definer fixent search_path = public, pg_temp : pg_temp
-- en dernier, sinon une table temporaire de l'appelant masquerait nos tables.

-- Tables ----------------------------------------------------------------------

create table public.officines (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  cree_le timestamptz default now()
);

create table public.membres (
  officine_id uuid not null references public.officines (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('proprietaire', 'comptable', 'saisie')),
  primary key (officine_id, user_id)
);

create index membres_user_id on public.membres (user_id);

create table public.invitations (
  code text primary key,
  officine_id uuid not null references public.officines (id) on delete cascade,
  role text not null check (role in ('comptable', 'saisie')),
  expire_le timestamptz not null,
  utilisee boolean not null default false
);

create sequence public.enregistrements_seq;

create table public.enregistrements (
  officine_id uuid not null references public.officines (id) on delete cascade,
  table_nom text not null
    check (table_nom in ('parametres', 'comptes', 'categories', 'operations', 'ecritures', 'meta')),
  cle text not null,
  maj text not null,
  donnees jsonb,
  seq bigint not null,
  auteur uuid,
  primary key (officine_id, table_nom, cle)
);

-- Lecture incrémentale : where officine_id = $1 and seq > $2 order by seq.
create index enregistrements_officine_seq on public.enregistrements (officine_id, seq);

-- Droits : lecture seule pour les connectés, rien pour anon -------------------
-- (Supabase accorde tout par défaut sur public ; on retire, y compris truncate,
-- qui échappe à la RLS, et la séquence, dont setval casserait l'ordre des seq.)

revoke all on public.officines, public.membres, public.invitations, public.enregistrements
  from public, anon, authenticated;
revoke all on sequence public.enregistrements_seq from public, anon, authenticated;

grant select on public.officines, public.membres, public.enregistrements to authenticated;
grant delete on public.membres to authenticated;

-- Rôle de l'appelant dans une officine (null s'il n'en est pas membre).
-- Hors du schéma public pour ne pas être exposée comme RPC ; security definer
-- pour que les règles RLS de membres puissent l'appeler sans récursion.
create schema prive;
revoke all on schema prive from public;
grant usage on schema prive to authenticated;

create function prive.role_appelant(officine uuid) returns text
language sql stable security definer
set search_path = public, pg_temp
as $$
  select m.role from public.membres m
   where m.officine_id = role_appelant.officine and m.user_id = auth.uid()
$$;

revoke all on function prive.role_appelant(uuid) from public, anon;
grant execute on function prive.role_appelant(uuid) to authenticated;

-- Vrai si `valeur` est une date de calendrier au format ISO AAAA-MM-JJ.
-- Les dates sont comparées comme des chaînes : ce format strict le permet.
create function prive.date_iso_valide(valeur text) returns boolean
language plpgsql stable
set search_path = pg_catalog, pg_temp
as $$
begin
  if valeur is null or valeur !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    return false;
  end if;
  return pg_catalog.to_char(valeur::date, 'YYYY-MM-DD') = valeur;
exception when others then
  return false; -- 2026-02-30, mois 13…
end
$$;

revoke all on function prive.date_iso_valide(text) from public, anon, authenticated;

-- RLS -------------------------------------------------------------------------

alter table public.officines enable row level security;
alter table public.membres enable row level security;
alter table public.invitations enable row level security;
alter table public.enregistrements enable row level security;

create policy officines_lecture on public.officines
  for select to authenticated
  using (prive.role_appelant(id) is not null);

create policy membres_lecture on public.membres
  for select to authenticated
  using (prive.role_appelant(officine_id) is not null);

-- Le propriétaire retire un membre (pas un propriétaire, donc pas lui-même).
create policy membres_retrait on public.membres
  for delete to authenticated
  using (prive.role_appelant(officine_id) = 'proprietaire' and role <> 'proprietaire');

create policy enregistrements_lecture on public.enregistrements
  for select to authenticated
  using (prive.role_appelant(officine_id) is not null);

-- invitations : aucune règle, donc aucun accès direct.

-- Fonctions serveur -------------------------------------------------------------

create function public.creer_officine(nom text) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  appelant uuid := auth.uid();
  nouvelle uuid;
begin
  if appelant is null then
    raise exception 'acces_refuse: utilisateur non connecté';
  end if;
  insert into officines (nom) values (creer_officine.nom) returning id into nouvelle;
  insert into membres (officine_id, user_id, role) values (nouvelle, appelant, 'proprietaire');
  return nouvelle;
end
$$;

create function public.creer_invitation(officine uuid, role text) returns text
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  -- 32 caractères, sans 0/O/1/I : chaque caractère prend 5 bits aléatoires.
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  octets bytea;
  nouveau text;
  i int;
begin
  if auth.uid() is null or prive.role_appelant(creer_invitation.officine) is null then
    raise exception 'acces_refuse: pas membre de cette officine';
  end if;
  if prive.role_appelant(creer_invitation.officine) <> 'proprietaire' then
    raise exception 'role_insuffisant: seul le propriétaire invite';
  end if;
  if creer_invitation.role is null or creer_invitation.role not in ('comptable', 'saisie') then
    raise exception 'invitation_invalide: rôle % non autorisé', creer_invitation.role;
  end if;
  loop
    -- gen_random_uuid() puise dans le générateur cryptographique ; ses octets
    -- 0 à 5 et 10 à 15 sont entièrement aléatoires.
    octets := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    nouveau := '';
    foreach i in array array[0, 1, 2, 3, 4, 5, 10, 11] loop
      nouveau := nouveau || pg_catalog.substr(alphabet, (pg_catalog.get_byte(octets, i) & 31) + 1, 1);
    end loop;
    begin
      insert into invitations (code, officine_id, role, expire_le)
      values (nouveau, creer_invitation.officine, creer_invitation.role, pg_catalog.now() + interval '7 days');
      return nouveau;
    exception when unique_violation then
      -- Collision (très improbable) : on tire un autre code.
    end;
  end loop;
end
$$;

create function public.rejoindre_officine(code text) returns uuid
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  appelant uuid := auth.uid();
  invitation invitations%rowtype;
begin
  if appelant is null then
    raise exception 'acces_refuse: utilisateur non connecté';
  end if;
  select * into invitation from invitations i
   where i.code = pg_catalog.upper(pg_catalog.btrim(rejoindre_officine.code))
   for update;
  if not found or invitation.utilisee or invitation.expire_le <= pg_catalog.now() then
    raise exception 'invitation_invalide: code inconnu, déjà utilisé ou expiré';
  end if;
  -- Déjà membre : le rôle actuel est gardé et le code reste disponible.
  if exists (select 1 from membres m
              where m.officine_id = invitation.officine_id and m.user_id = appelant) then
    return invitation.officine_id;
  end if;
  insert into membres (officine_id, user_id, role)
  values (invitation.officine_id, appelant, invitation.role);
  update invitations set utilisee = true where invitations.code = invitation.code;
  return invitation.officine_id;
end
$$;

-- Applique un lot de changements {table, cle, maj, donnees|null}, tout ou rien.
-- Règle : un changement ne remplace la version stockée que si son maj est
-- strictement supérieur (ordre de chaîne) ; sinon il est ignoré sans erreur.
-- Chaque version acceptée, suppression comprise (donnees null), reçoit un seq.
create function public.envoyer_changements(officine uuid, changements jsonb) returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  appelant uuid := auth.uid();
  role_membre text;
  date_cloture text;
  changement jsonb;
  t text;
  k text;
  m text;
  d jsonb;
  stocke enregistrements%rowtype;
begin
  role_membre := prive.role_appelant(envoyer_changements.officine);
  if appelant is null or role_membre is null then
    raise exception 'acces_refuse: pas membre de cette officine';
  end if;
  if changements is null or pg_catalog.jsonb_typeof(changements) <> 'array' then
    raise exception 'changement_invalide: un tableau de changements est attendu';
  end if;

  -- Un lot à la fois par officine : les seq sont validés dans l'ordre où ils
  -- sont attribués, un client qui lit « seq > curseur » n'en saute aucun.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(envoyer_changements.officine::text, 0));

  -- Clôture stockée avant ce lot (meta : donnees = {cle, valeur, maj}).
  select e.donnees->>'valeur' into date_cloture
    from enregistrements e
   where e.officine_id = envoyer_changements.officine
     and e.table_nom = 'meta' and e.cle = 'dateCloture';

  for changement in select value from pg_catalog.jsonb_array_elements(changements) loop
    t := changement->>'table';
    k := changement->>'cle';
    m := changement->>'maj';
    d := changement->'donnees';
    if pg_catalog.jsonb_typeof(d) = 'null' then
      d := null;
    end if;
    if t is null or t not in ('parametres', 'comptes', 'categories', 'operations', 'ecritures', 'meta')
       or k is null or m is null or m = '' then
      raise exception 'changement_invalide: %', changement;
    end if;
    if role_membre = 'saisie' and t not in ('operations', 'ecritures') then
      raise exception 'role_insuffisant: la saisie ne modifie que les opérations et écritures (%)', t;
    end if;
    -- Une date absente ou mal formée contournerait la clôture : lot refusé.
    if d is not null and t in ('operations', 'ecritures')
       and not prive.date_iso_valide(d->>'date') then
      raise exception 'changement_invalide: % % sans date AAAA-MM-JJ valide', t, k;
    end if;
    if d is not null and t = 'meta' and k = 'dateCloture'
       and not prive.date_iso_valide(d->>'valeur') then
      raise exception 'changement_invalide: dateCloture sans date AAAA-MM-JJ valide';
    end if;

    select * into stocke from enregistrements e
     where e.officine_id = envoyer_changements.officine and e.table_nom = t and e.cle = k;
    if found and m collate "C" <= stocke.maj collate "C" then
      continue; -- version plus ancienne ou égale : ignorée
    end if;

    if t in ('operations', 'ecritures') and date_cloture is not null then
      if (found and (stocke.donnees->>'date') collate "C" <= date_cloture collate "C")
         or (d->>'date') collate "C" <= date_cloture collate "C" then
        raise exception 'periode_cloturee: % % dans la période close au %', t, k, date_cloture;
      end if;
    end if;

    insert into enregistrements (officine_id, table_nom, cle, maj, donnees, seq, auteur)
    values (envoyer_changements.officine, t, k, m, d, pg_catalog.nextval('public.enregistrements_seq'), appelant)
    on conflict (officine_id, table_nom, cle) do update
      set maj = excluded.maj, donnees = excluded.donnees, seq = excluded.seq, auteur = excluded.auteur;
  end loop;
end
$$;

revoke all on function public.creer_officine(text) from public, anon;
revoke all on function public.creer_invitation(uuid, text) from public, anon;
revoke all on function public.rejoindre_officine(text) from public, anon;
revoke all on function public.envoyer_changements(uuid, jsonb) from public, anon;
grant execute on function public.creer_officine(text) to authenticated;
grant execute on function public.creer_invitation(uuid, text) to authenticated;
grant execute on function public.rejoindre_officine(text) to authenticated;
grant execute on function public.envoyer_changements(uuid, jsonb) to authenticated;
