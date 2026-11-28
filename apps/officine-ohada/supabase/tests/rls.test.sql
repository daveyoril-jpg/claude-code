-- Tests de sécurité du schéma Supabase (RLS, rôles, fonctions serveur).
-- Chaque cas est un bloc DO qui lève une exception « ECHEC » si le résultat
-- est inattendu ; psql s'arrête alors (ON_ERROR_STOP) et la dernière ligne
-- n'est jamais affichée.

set client_min_messages = warning;

-- Utilisateurs : A propriétaire de X, B étranger, C saisie de X,
-- D comptable de X, E propriétaire d'une autre officine Y.
insert into auth.users (id, email) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'a@test'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'b@test'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'c@test'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'd@test'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'e@test');

\set en_A 'reset role; set role authenticated; set request.jwt.claim.sub = ''aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'';'
\set en_B 'reset role; set role authenticated; set request.jwt.claim.sub = ''bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'';'
\set en_C 'reset role; set role authenticated; set request.jwt.claim.sub = ''cccccccc-cccc-4ccc-8ccc-cccccccccccc'';'
\set en_D 'reset role; set role authenticated; set request.jwt.claim.sub = ''dddddddd-dddd-4ddd-8ddd-dddddddddddd'';'
\set en_E 'reset role; set role authenticated; set request.jwt.claim.sub = ''eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'';'
\set en_admin 'reset role; reset request.jwt.claim.sub;'

-- Outils de test (base jetable) ----------------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.verifier(condition boolean, message text) returns void
language plpgsql as $$
begin
  if condition is not true then
    raise exception 'ECHEC : %', message;
  end if;
end
$$;

-- Exécute `requete` et exige une erreur dont le message commence par `prefixe`.
create function tests.erreur_attendue(requete text, prefixe text, message text) returns void
language plpgsql as $$
begin
  begin
    execute requete;
  exception when others then
    if sqlerrm like prefixe || '%' then
      return;
    end if;
    raise exception 'ECHEC : % (erreur inattendue : %)', message, sqlerrm;
  end;
  raise exception 'ECHEC : % (aucune erreur, attendu « % »)', message, prefixe;
end
$$;

-- Officine X (partagée par les blocs suivants via un réglage de session).
create function tests.x() returns uuid language sql stable
as $$ select current_setting('tests.x')::uuid $$;
create function tests.y() returns uuid language sql stable
as $$ select current_setting('tests.y')::uuid $$;

grant execute on all functions in schema tests to anon, authenticated;

-- 1. Création d'officine ------------------------------------------------------
:en_A
do $$
declare
  x uuid;
begin
  x := creer_officine('Pharmacie du Centre');
  perform set_config('tests.x', x::text, false);
  perform tests.verifier(
    (select count(*) from officines where id = x and nom = 'Pharmacie du Centre') = 1,
    'A voit son officine X');
  perform tests.verifier(
    (select role from membres where officine_id = x and user_id = auth.uid()) = 'proprietaire',
    'A est propriétaire de X');
  perform envoyer_changements(x, '[
    {"table":"parametres","cle":"officine","maj":"000000000000010-0000-a","donnees":{"nom":"Pharmacie du Centre"}},
    {"table":"comptes","cle":"571","maj":"000000000000010-0001-a","donnees":{"numero":"571","libelle":"Caisse"}}
  ]'::jsonb);
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = x) = 2,
    'A envoie paramètres et comptes');
end
$$;

:en_E
do $$
declare
  y uuid;
begin
  y := creer_officine('Pharmacie de la Gare');
  perform set_config('tests.y', y::text, false);
  perform envoyer_changements(y, '[
    {"table":"comptes","cle":"571","maj":"000000000000010-0000-e","donnees":{"numero":"571","libelle":"Caisse Y"}}
  ]'::jsonb);
end
$$;

-- 2. Isolement entre officines ------------------------------------------------
:en_B
do $$
begin
  perform tests.verifier((select count(*) from enregistrements) = 0, 'B ne voit aucun enregistrement');
  perform tests.verifier((select count(*) from officines) = 0, 'B ne voit aucune officine');
  perform tests.verifier((select count(*) from membres) = 0, 'B ne voit aucun membre');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-b","maj":"000000000000020-0000-b","donnees":{"date":"2026-05-01"}}]'),
    'acces_refuse', 'B ne peut pas écrire dans X');
  perform tests.erreur_attendue(
    format('select creer_invitation(%L, %L)', tests.x(), 'saisie'),
    'acces_refuse', 'B ne peut pas inviter dans X');
end
$$;

:en_E
do $$
begin
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = tests.x()) = 0,
    'E (membre de Y) ne voit rien de X');
  perform tests.verifier(
    (select count(*) from enregistrements) = 1,
    'E ne voit que les enregistrements de Y');
  perform tests.verifier(
    (select count(*) from officines) = 1 and (select count(*) from membres) = 1,
    'E ne voit que Y et ses membres');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"comptes","cle":"571","maj":"999999999999999-0000-e","donnees":{"libelle":"pirate"}}]'),
    'acces_refuse', 'E ne peut pas écrire dans X');
end
$$;

-- 3. Invitations --------------------------------------------------------------
:en_A
do $$
declare
  code_c text;
  code_d text;
begin
  code_c := creer_invitation(tests.x(), 'saisie');
  code_d := creer_invitation(tests.x(), 'comptable');
  perform tests.verifier(code_c ~ '^[A-HJ-NP-Z2-9]{8}$', 'format du code : ' || code_c);
  perform tests.verifier(code_d ~ '^[A-HJ-NP-Z2-9]{8}$', 'format du code : ' || code_d);
  perform tests.verifier(code_c <> code_d, 'codes distincts');
  perform set_config('tests.code_c', code_c, false);
  perform set_config('tests.code_d', code_d, false);
  perform tests.erreur_attendue(
    format('select creer_invitation(%L, %L)', tests.x(), 'proprietaire'),
    'invitation_invalide', 'on n''invite pas un propriétaire');
end
$$;

:en_admin
do $$
begin
  perform tests.verifier(
    (select bool_and(expire_le between now() + interval '7 days' - interval '1 minute'
                                   and now() + interval '7 days' + interval '1 minute')
       from invitations),
    'une invitation expire dans 7 jours');
end
$$;

-- 4. Rôle saisie --------------------------------------------------------------
:en_C
do $$
begin
  perform tests.verifier(
    rejoindre_officine(lower(current_setting('tests.code_c'))) = tests.x(),
    'C rejoint X (code insensible à la casse)');
  perform tests.verifier(
    (select role from membres where officine_id = tests.x() and user_id = auth.uid()) = 'saisie',
    'C est saisie');
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = tests.x()) = 2,
    'C lit les enregistrements de X');
  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-1","maj":"000000000000030-0000-c","donnees":{"date":"2026-02-10","montant":5000}},
    {"table":"ecritures","cle":"ec-1","maj":"000000000000030-0001-c","donnees":{"date":"2026-02-10","operationId":"op-1"}}
  ]'::jsonb);
  perform tests.verifier(
    (select auteur from enregistrements where officine_id = tests.x() and table_nom = 'operations' and cle = 'op-1')
      = auth.uid(),
    'C envoie une opération et son écriture (auteur enregistré)');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"parametres","cle":"officine","maj":"999999999999999-0000-c","donnees":{"nom":"x"}}]'),
    'role_insuffisant', 'C ne peut pas envoyer de paramètres');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"comptes","cle":"571","maj":"999999999999999-0000-c","donnees":{"libelle":"x"}}]'),
    'role_insuffisant', 'C ne peut pas envoyer de comptes');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"categories","cle":"cat-1","maj":"999999999999999-0000-c","donnees":{"nom":"x"}}]'),
    'role_insuffisant', 'C ne peut pas envoyer de catégories');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"meta","cle":"dateCloture","maj":"999999999999999-0000-c","donnees":{"cle":"dateCloture","valeur":"2025-12-31"}}]'),
    'role_insuffisant', 'C ne peut pas changer la date de clôture');
  -- Un lot est tout ou rien.
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-lot","maj":"000000000000031-0000-c","donnees":{"date":"2026-05-01"}},
        {"table":"comptes","cle":"571","maj":"999999999999999-0000-c","donnees":{"libelle":"x"}}]'),
    'role_insuffisant', 'lot contenant un changement interdit');
  perform tests.verifier(
    not exists (select 1 from enregistrements where cle = 'op-lot'),
    'rien n''est écrit d''un lot refusé');
end
$$;

-- 5. Rôle comptable -----------------------------------------------------------
:en_D
do $$
begin
  perform tests.verifier(
    rejoindre_officine(current_setting('tests.code_d')) = tests.x(), 'D rejoint X');
  perform tests.verifier(
    (select role from membres where officine_id = tests.x() and user_id = auth.uid()) = 'comptable',
    'D est comptable');
  perform envoyer_changements(tests.x(), '[
    {"table":"parametres","cle":"officine","maj":"000000000000040-0000-d","donnees":{"nom":"Pharmacie du Centre SARL"}}
  ]'::jsonb);
  perform tests.verifier(
    (select donnees->>'nom' from enregistrements
      where officine_id = tests.x() and table_nom = 'parametres' and cle = 'officine') = 'Pharmacie du Centre SARL',
    'D envoie des paramètres');
  perform tests.erreur_attendue(
    format('select creer_invitation(%L, %L)', tests.x(), 'saisie'),
    'role_insuffisant', 'D ne peut pas créer d''invitation');
  delete from membres where officine_id = tests.x() and user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  perform tests.verifier(
    (select count(*) from membres where officine_id = tests.x()) = 3,
    'D ne peut pas retirer de membre');
end
$$;

-- 6. Codes utilisés, expirés, inconnus ---------------------------------------
:en_admin
insert into invitations (code, officine_id, role, expire_le)
select 'EXPIRE22', current_setting('tests.x')::uuid, 'saisie', now() - interval '1 second';

:en_B
do $$
begin
  perform tests.erreur_attendue(
    format('select rejoindre_officine(%L)', current_setting('tests.code_c')),
    'invitation_invalide', 'code déjà utilisé');
  perform tests.erreur_attendue(
    'select rejoindre_officine(''EXPIRE22'')', 'invitation_invalide', 'code expiré');
  perform tests.erreur_attendue(
    'select rejoindre_officine(''ZZZZZZZZ'')', 'invitation_invalide', 'code inconnu');
  perform tests.verifier((select count(*) from membres) = 0, 'B n''est toujours membre de rien');
end
$$;

-- Une table temporaire ne doit pas masquer les tables des fonctions security definer.
create temp table invitations (code text, officine_id uuid, role text, expire_le timestamptz, utilisee boolean);
insert into pg_temp.invitations
select 'PIRATE22', current_setting('tests.x')::uuid, 'comptable', now() + interval '1 day', false;
do $$
begin
  perform tests.erreur_attendue(
    'select rejoindre_officine(''PIRATE22'')', 'invitation_invalide', 'fausse invitation en table temporaire');
  perform tests.verifier((select count(*) from membres) = 0, 'B n''a pas rejoint X par une table temporaire');
end
$$;
drop table pg_temp.invitations;

-- 7. Règle maj : seul un maj strictement plus grand l'emporte ----------------
:en_A
do $$
declare
  seq_avant bigint;
  seq_apres bigint;
begin
  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-2","maj":"000000000000050-0002-a","donnees":{"date":"2026-04-20","montant":100}}
  ]'::jsonb);
  select seq into seq_avant from enregistrements where officine_id = tests.x() and cle = 'op-2';

  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-2","maj":"000000000000050-0001-a","donnees":{"date":"2026-04-20","montant":999}},
    {"table":"operations","cle":"op-2","maj":"000000000000050-0002-a","donnees":{"date":"2026-04-20","montant":888}}
  ]'::jsonb);
  perform tests.verifier(
    (select donnees->>'montant' from enregistrements where officine_id = tests.x() and cle = 'op-2') = '100'
      and (select seq from enregistrements where officine_id = tests.x() and cle = 'op-2') = seq_avant,
    'un maj plus ancien ou égal est ignoré sans erreur');

  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-2","maj":"000000000000050-0003-a","donnees":{"date":"2026-04-20","montant":200}}
  ]'::jsonb);
  select seq into seq_apres from enregistrements where officine_id = tests.x() and cle = 'op-2';
  perform tests.verifier(
    (select donnees->>'montant' from enregistrements where officine_id = tests.x() and cle = 'op-2') = '200'
      and seq_apres > seq_avant,
    'un maj plus récent remplace la version et reçoit un nouveau seq');

  -- Suppression : donnees null, nouveau maj, nouveau seq.
  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-2","maj":"000000000000050-0004-a","donnees":null}
  ]'::jsonb);
  perform tests.verifier(
    (select donnees is null and maj = '000000000000050-0004-a' and seq > seq_apres
       from enregistrements where officine_id = tests.x() and cle = 'op-2'),
    'une suppression est conservée (donnees null) avec un nouveau seq');

  -- Le même identifiant dans une autre officine n'est pas touché.
  perform tests.verifier(
    (select count(*) from enregistrements where cle = 'op-2') = 1,
    'les clés sont propres à chaque officine');

  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"inconnue","cle":"k","maj":"000000000000050-0005-a","donnees":{}}]'),
    'changement_invalide', 'table inconnue refusée');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"k","donnees":{}}]'),
    'changement_invalide', 'maj manquant refusé');
end
$$;

-- 8. Période clôturée ---------------------------------------------------------
:en_A
do $$
begin
  perform envoyer_changements(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000060-0000-a","donnees":{"cle":"dateCloture","valeur":"2026-03-31","maj":"000000000000060-0000-a"}}
  ]'::jsonb);
end
$$;

:en_C
do $$
begin
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-3","maj":"000000000000061-0000-c","donnees":{"date":"2026-03-31"}}]'),
    'periode_cloturee', 'opération datée du jour de clôture');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-3","maj":"000000000000061-0000-c","donnees":{"date":"2026-01-15"}}]'),
    'periode_cloturee', 'opération antérieure à la clôture');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"ecritures","cle":"ec-3","maj":"000000000000061-0000-c","donnees":{"date":"2026-03-01","operationId":"op-3"}}]'),
    'periode_cloturee', 'écriture antérieure à la clôture');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-1","maj":"000000000000061-0000-c","donnees":{"date":"2026-04-10","montant":5000}}]'),
    'periode_cloturee', 'déplacer hors de la période close une opération clôturée');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"ecritures","cle":"ec-1","maj":"000000000000061-0000-c","donnees":null}]'),
    'periode_cloturee', 'supprimer une écriture clôturée');
  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-4","maj":"000000000000061-0000-c","donnees":{"date":"2026-04-01"}},
    {"table":"ecritures","cle":"ec-4","maj":"000000000000061-0001-c","donnees":{"date":"2026-04-01","operationId":"op-4"}}
  ]'::jsonb);
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = tests.x() and cle in ('op-4', 'ec-4')) = 2,
    'une opération après la clôture est acceptée');
  -- Une version périmée d'une opération clôturée est ignorée, sans erreur ni écriture.
  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-1","maj":"000000000000001-0000-c","donnees":{"date":"2026-02-11"}}
  ]'::jsonb);
  perform tests.verifier(
    (select donnees->>'date' from enregistrements where officine_id = tests.x() and cle = 'op-1') = '2026-02-10',
    'version périmée ignorée');
end
$$;

:en_A
do $$
begin
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-5","maj":"000000000000070-0000-a","donnees":{"date":"2026-03-30"}}]'),
    'periode_cloturee', 'la clôture s''impose aussi au propriétaire');
  -- Un lot qui fait avancer la clôture est jugé selon la clôture stockée avant lui.
  perform envoyer_changements(tests.x(), '[
    {"table":"operations","cle":"op-6","maj":"000000000000070-0000-a","donnees":{"date":"2026-04-15"}},
    {"table":"meta","cle":"dateCloture","maj":"000000000000070-0001-a","donnees":{"cle":"dateCloture","valeur":"2026-04-30","maj":"000000000000070-0001-a"}}
  ]'::jsonb);
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-6","maj":"000000000000071-0000-a","donnees":{"date":"2026-05-02"}}]'),
    'periode_cloturee', 'la nouvelle clôture s''applique aux lots suivants');

  -- Une date absente ou mal formée ne contourne pas la clôture : lot refusé en entier.
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-d1","maj":"000000000000072-0000-a","donnees":{"montant":1}}]'),
    'changement_invalide', 'opération sans date');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-d2","maj":"000000000000072-0000-a","donnees":{"date":"2026-3-05"}}]'),
    'changement_invalide', 'opération à date non ISO');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-d3","maj":"000000000000072-0000-a","donnees":{"date":"2026-02-30"}}]'),
    'changement_invalide', 'opération à date inexistante');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-d4","maj":"000000000000072-0000-a","donnees":{"date":20260505}}]'),
    'changement_invalide', 'opération à date numérique');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-d5","maj":"000000000000072-0000-a","donnees":{"date":"2026-06-01"}},
        {"table":"ecritures","cle":"ec-d5","maj":"000000000000072-0001-a","donnees":{"operationId":"op-d5"}}]'),
    'changement_invalide', 'écriture sans date');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"meta","cle":"dateCloture","maj":"000000000000072-0000-a","donnees":{"cle":"dateCloture","valeur":"31/05/2026"}}]'),
    'changement_invalide', 'date de clôture mal formée');
  perform tests.verifier(
    not exists (select 1 from enregistrements where cle like '%-d_')
      and (select donnees->>'valeur' from enregistrements
            where officine_id = tests.x() and table_nom = 'meta' and cle = 'dateCloture') = '2026-04-30',
    'rien n''est écrit des lots à date invalide');
  -- La clôture de X ne concerne pas Y.
end
$$;

:en_E
do $$
begin
  perform envoyer_changements(tests.y(), '[
    {"table":"operations","cle":"op-y","maj":"000000000000072-0000-e","donnees":{"date":"2026-01-02"}}
  ]'::jsonb);
end
$$;

-- 9. Aucune écriture directe ------------------------------------------------
:en_A
do $$
begin
  perform tests.erreur_attendue(
    format('insert into enregistrements (officine_id, table_nom, cle, maj, donnees, seq) values (%L, %L, %L, %L, %L, 1)',
      tests.x(), 'comptes', 'k', '999999999999999-0000-a', '{}'),
    'permission denied', 'insert direct dans enregistrements');
  perform tests.erreur_attendue(
    'update enregistrements set maj = ''z''', 'permission denied', 'update direct');
  perform tests.erreur_attendue(
    'delete from enregistrements', 'permission denied', 'delete direct');
  perform tests.erreur_attendue(
    'truncate enregistrements', 'permission denied', 'truncate direct');
  perform tests.erreur_attendue(
    'select nextval(''enregistrements_seq'')', 'permission denied', 'nextval direct');
  perform tests.erreur_attendue(
    'select setval(''enregistrements_seq'', 1)', 'permission denied', 'setval direct');
  perform tests.erreur_attendue(
    format('insert into membres (officine_id, user_id, role) values (%L, %L, %L)',
      tests.y(), auth.uid(), 'proprietaire'),
    'permission denied', 'insert direct dans membres');
  perform tests.erreur_attendue(
    'update membres set role = ''proprietaire''', 'permission denied', 'update direct de membres');
  perform tests.erreur_attendue(
    'insert into officines (nom) values (''pirate'')', 'permission denied', 'insert direct dans officines');
  perform tests.erreur_attendue(
    'update officines set nom = ''pirate''', 'permission denied', 'update direct de officines');
  perform tests.erreur_attendue(
    'select * from invitations', 'permission denied', 'lecture directe des invitations');
  perform tests.erreur_attendue(
    'update invitations set utilisee = false', 'permission denied', 'update direct des invitations');
end
$$;

-- 10. Lecture côté client -----------------------------------------------------
:en_D
do $$
declare
  seqs bigint[];
begin
  select array_agg(seq) into seqs from (
    select table_nom, cle, maj, donnees, seq from enregistrements
     where officine_id = tests.x() and seq > 0 order by seq limit 100
  ) r;
  perform tests.verifier(
    seqs = (select array_agg(s order by s) from unnest(seqs) s) and cardinality(seqs) = 9,
    'la lecture par seq renvoie les 9 enregistrements de X dans l''ordre');
end
$$;

-- 11. Retrait d'un membre ----------------------------------------------------
:en_A
do $$
begin
  delete from membres where officine_id = tests.x() and user_id = auth.uid();
  perform tests.verifier(
    exists (select 1 from membres where officine_id = tests.x() and user_id = auth.uid()),
    'le propriétaire ne se retire pas lui-même');
  delete from membres where officine_id = tests.y();
  delete from membres where officine_id = tests.x() and user_id = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  perform tests.verifier(
    (select count(*) from membres where officine_id = tests.x()) = 2,
    'A retire C');
end
$$;

:en_E
do $$
begin
  perform tests.verifier(
    (select count(*) from membres where officine_id = tests.y()) = 1,
    'A ne peut pas retirer les membres de Y');
end
$$;

:en_C
do $$
begin
  perform tests.verifier(
    (select count(*) from enregistrements) = 0 and (select count(*) from officines) = 0,
    'C retiré ne voit plus rien');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(),
      '[{"table":"operations","cle":"op-c","maj":"000000000000080-0000-c","donnees":{"date":"2026-06-01"}}]'),
    'acces_refuse', 'C retiré ne peut plus écrire');
end
$$;

-- 12. Utilisateur non connecté -----------------------------------------------
reset role;
reset request.jwt.claim.sub;
set role anon;
do $$
begin
  perform tests.erreur_attendue(
    'select creer_officine(''anonyme'')', 'permission denied', 'anon ne crée pas d''officine');
  perform tests.erreur_attendue(
    format('select envoyer_changements(%L, %L::jsonb)', tests.x(), '[]'),
    'permission denied', 'anon n''envoie rien');
  perform tests.erreur_attendue(
    'select rejoindre_officine(''ZZZZZZZZ'')', 'permission denied', 'anon ne rejoint rien');
  perform tests.erreur_attendue(
    'select count(*) from enregistrements', 'permission denied', 'anon ne lit rien');
end
$$;

reset role;
set role authenticated;
do $$
begin
  perform tests.erreur_attendue(
    'select creer_officine(''sans jeton'')', 'acces_refuse', 'sans utilisateur, pas d''officine');
end
$$;

reset role;
\echo 'TOUS LES TESTS SQL PASSENT'
