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

-- Envoie `changements` et exige exactement les refus `attendu` (ordre indifférent).
create function tests.refus_attendu(officine uuid, changements text, attendu text, message text) returns void
language plpgsql as $$
declare
  obtenu jsonb;
begin
  obtenu := envoyer_changements(officine, changements::jsonb);
  if (select jsonb_agg(e order by e::text) from jsonb_array_elements(obtenu) e)
     is distinct from (select jsonb_agg(e order by e::text) from jsonb_array_elements(attendu::jsonb) e) then
    raise exception 'ECHEC : % (refus obtenus : %, attendus : %)', message, obtenu, attendu;
  end if;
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
  perform tests.refus_attendu(x, '[
    {"table":"parametres","cle":"officine","maj":"000000000000010-0000-a","donnees":{"nom":"Pharmacie du Centre"}},
    {"table":"comptes","cle":"571","maj":"000000000000010-0001-a","donnees":{"numero":"571","libelle":"Caisse"}},
    {"table":"ecritures","cle":"an-1","maj":"000000000000010-0002-a","donnees":{"date":"2026-01-01","operationId":null,"journal":"AN"}}
  ]', '[]', 'A envoie sans refus');
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = x) = 3,
    'A envoie paramètres, comptes et ouverture');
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
    (select count(*) from enregistrements where officine_id = tests.x()) = 3,
    'C lit les enregistrements de X');
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-1","maj":"000000000000030-0000-c","donnees":{"date":"2026-02-10","montant":5000}},
    {"table":"ecritures","cle":"ec-1","maj":"000000000000030-0001-c","donnees":{"date":"2026-02-10","operationId":"op-1"}}
  ]', '[]', 'C envoie une opération et son écriture sans refus');
  perform tests.verifier(
    (select auteur from enregistrements where officine_id = tests.x() and table_nom = 'operations' and cle = 'op-1')
      = auth.uid(),
    'C envoie une opération et son écriture (auteur enregistré)');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"parametres","cle":"officine","maj":"999999999999999-0000-c","donnees":{"nom":"x"}}]',
    '[{"table":"parametres","cle":"officine","motif":"role_insuffisant"}]', 'C ne peut pas envoyer de paramètres');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"comptes","cle":"571","maj":"999999999999999-0000-c","donnees":{"libelle":"x"}}]',
    '[{"table":"comptes","cle":"571","motif":"role_insuffisant"}]', 'C ne peut pas envoyer de comptes');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"categories","cle":"cat-1","maj":"999999999999999-0000-c","donnees":{"nom":"x"}}]',
    '[{"table":"categories","cle":"cat-1","motif":"role_insuffisant"}]', 'C ne peut pas envoyer de catégories');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"meta","cle":"dateCloture","maj":"999999999999999-0000-c","donnees":{"cle":"dateCloture","valeur":"2025-12-31"}}]',
    '[{"table":"meta","cle":"dateCloture","motif":"role_insuffisant"}]', 'C ne peut pas changer la date de clôture');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"meta","cle":"n1:2026","maj":"999999999999999-0000-c","donnees":{"cle":"n1:2026","valeur":{"TA":1}}}]',
    '[{"table":"meta","cle":"n1:2026","motif":"role_insuffisant"}]', 'C ne peut pas saisir de chiffres N-1');
  -- Les changements acceptés d'un lot sont écrits, les refusés ne le sont pas.
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-lot","maj":"000000000000031-0000-c","donnees":{"date":"2026-05-01"}},
      {"table":"comptes","cle":"571","maj":"999999999999999-0000-c","donnees":{"libelle":"x"}}]',
    '[{"table":"comptes","cle":"571","motif":"role_insuffisant"}]', 'lot contenant un changement interdit');
  perform tests.verifier(
    exists (select 1 from enregistrements where cle = 'op-lot')
      and (select donnees->>'libelle' from enregistrements
            where officine_id = tests.x() and table_nom = 'comptes' and cle = '571') = 'Caisse',
    'le changement accepté est écrit, le refusé ne l''est pas');
  -- La saisie ne crée ni ne supprime d'écriture sans opération (bilan d'ouverture).
  perform tests.refus_attendu(tests.x(),
    '[{"table":"ecritures","cle":"ouverture","maj":"000000000000032-0000-c","donnees":{"date":"2026-01-01","operationId":null,"journal":"AN"}},
      {"table":"ecritures","cle":"ec-sans-op","maj":"000000000000032-0000-c","donnees":{"date":"2026-01-01","journal":"AN"}}]',
    '[{"table":"ecritures","cle":"ouverture","motif":"role_insuffisant"},
      {"table":"ecritures","cle":"ec-sans-op","motif":"role_insuffisant"}]',
    'C ne crée pas d''écriture d''ouverture');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"ecritures","cle":"an-1","maj":"000000000000032-0001-c","donnees":null}]',
    '[{"table":"ecritures","cle":"an-1","motif":"role_insuffisant"}]', 'C ne supprime pas l''écriture d''ouverture');
  -- Ni l'écraser en la rattachant à une opération (refus de groupe : l'opération aussi).
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-x","maj":"000000000000032-0002-c","donnees":{"date":"2026-01-01"}},
      {"table":"ecritures","cle":"an-1","maj":"000000000000032-0002-c","donnees":{"date":"2026-01-01","operationId":"op-x","journal":"AN"}}]',
    '[{"table":"operations","cle":"op-x","motif":"role_insuffisant"},
      {"table":"ecritures","cle":"an-1","motif":"role_insuffisant"}]',
    'C n''écrase pas l''écriture d''ouverture stockée');
  perform tests.verifier(
    (select maj = '000000000000010-0002-a' and donnees->>'operationId' is null and donnees->>'journal' = 'AN'
       from enregistrements where officine_id = tests.x() and cle = 'an-1')
      and not exists (select 1 from enregistrements where cle = 'op-x'),
    'l''écriture d''ouverture stockée est inchangée');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"ecritures","cle":"ec-inconnue","maj":"999999999999999-0000-c","donnees":null}]',
    '[]', 'supprimer une écriture inconnue est sans effet');
  perform tests.verifier(
    (select donnees is not null from enregistrements where officine_id = tests.x() and cle = 'an-1')
      and not exists (select 1 from enregistrements where cle in ('ouverture', 'ec-sans-op', 'ec-inconnue')),
    'rien n''est écrit des écritures refusées à la saisie');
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

  perform tests.refus_attendu(tests.x(),
    '[{"table":"inconnue","cle":"k","maj":"000000000000050-0005-a","donnees":{}}]',
    '[{"table":"inconnue","cle":"k","motif":"changement_invalide"}]', 'table inconnue refusée');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"k","donnees":{"date":"2026-04-20"}}]',
    '[{"table":"operations","cle":"k","motif":"changement_invalide"}]', 'maj manquant refusé');
  -- Format de maj : ms(15)-compteur(4)-appareil.
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"k1","maj":"zzz","donnees":{"date":"2026-04-20"}},
      {"table":"operations","cle":"k2","maj":"000000000000050-0005","donnees":{"date":"2026-04-20"}},
      {"table":"operations","cle":"k3","maj":"00000000000050-0005-a","donnees":{"date":"2026-04-20"}},
      {"table":"operations","cle":"k4","maj":"999999999999999-99999-a","donnees":{"date":"2026-04-20"}},
      {"table":"operations","cle":"k5","maj":"000000000000050-0005-a","donnees":{"date":"2026-04-20"}}]',
    '[{"table":"operations","cle":"k1","motif":"changement_invalide"},
      {"table":"operations","cle":"k2","motif":"changement_invalide"},
      {"table":"operations","cle":"k3","motif":"changement_invalide"},
      {"table":"operations","cle":"k4","motif":"changement_invalide"}]',
    'maj mal formé refusé');
  perform tests.verifier(
    not exists (select 1 from enregistrements where cle in ('k', 'k1', 'k2', 'k3', 'k4'))
      and exists (select 1 from enregistrements where cle = 'k5'),
    'seul le maj bien formé est écrit');

  -- Opération ouverte dont l'écriture est datée avant la future clôture (section 8).
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-8","maj":"000000000000050-0006-a","donnees":{"date":"2026-04-05"}},
    {"table":"ecritures","cle":"ec-8","maj":"000000000000050-0006-a","donnees":{"date":"2026-03-05","operationId":"op-8"}}
  ]', '[]', 'A envoie op-8 et ec-8');
end
$$;

-- 8. Période clôturée ---------------------------------------------------------
:en_A
do $$
begin
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000060-0000-a","donnees":{"cle":"dateCloture","valeur":"2026-03-31","maj":"000000000000060-0000-a"}}
  ]', '[]', 'A clôture au 31/03');
end
$$;

:en_C
do $$
begin
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-3","maj":"000000000000061-0000-c","donnees":{"date":"2026-03-31"}}]',
    '[{"table":"operations","cle":"op-3","motif":"periode_cloturee"}]', 'opération datée du jour de clôture');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-3","maj":"000000000000061-0000-c","donnees":{"date":"2026-01-15"}}]',
    '[{"table":"operations","cle":"op-3","motif":"periode_cloturee"}]', 'opération antérieure à la clôture');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"ecritures","cle":"ec-3","maj":"000000000000061-0000-c","donnees":{"date":"2026-03-01","operationId":"op-3"}}]',
    '[{"table":"ecritures","cle":"ec-3","motif":"periode_cloturee"}]', 'écriture antérieure à la clôture');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-1","maj":"000000000000061-0000-c","donnees":{"date":"2026-04-10","montant":5000}}]',
    '[{"table":"operations","cle":"op-1","motif":"periode_cloturee"}]', 'déplacer hors de la période close une opération clôturée');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"ecritures","cle":"ec-1","maj":"000000000000061-0000-c","donnees":null}]',
    '[{"table":"ecritures","cle":"ec-1","motif":"periode_cloturee"}]', 'supprimer une écriture clôturée');
  -- Une opération et ses écritures sont refusées ensemble.
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-7","maj":"000000000000061-0001-c","donnees":{"date":"2026-04-10"}},
    {"table":"ecritures","cle":"ec-7","maj":"000000000000061-0001-c","donnees":{"date":"2026-03-15","operationId":"op-7"}},
    {"table":"operations","cle":"op-4","maj":"000000000000061-0000-c","donnees":{"date":"2026-04-01"}},
    {"table":"ecritures","cle":"ec-4","maj":"000000000000061-0001-c","donnees":{"date":"2026-04-01","operationId":"op-4"}}
  ]', '[{"table":"operations","cle":"op-7","motif":"periode_cloturee"},
        {"table":"ecritures","cle":"ec-7","motif":"periode_cloturee"}]',
    'une écriture refusée entraîne son opération');
  perform tests.verifier(
    not exists (select 1 from enregistrements where cle in ('op-3', 'ec-3', 'op-7', 'ec-7'))
      and (select donnees->>'date' from enregistrements where officine_id = tests.x() and cle = 'op-1') = '2026-02-10'
      and (select donnees is not null from enregistrements where officine_id = tests.x() and cle = 'ec-1'),
    'rien n''est écrit des changements refusés');
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = tests.x() and cle in ('op-4', 'ec-4')) = 2,
    'une opération après la clôture est acceptée dans le même lot');
  -- Suppression : l'écriture stockée (clôturée) rattache la suppression à son opération.
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-8","maj":"000000000000061-0002-c","donnees":null},
    {"table":"ecritures","cle":"ec-8","maj":"000000000000061-0002-c","donnees":null}
  ]', '[{"table":"operations","cle":"op-8","motif":"periode_cloturee"},
        {"table":"ecritures","cle":"ec-8","motif":"periode_cloturee"}]',
    'supprimer une opération dont l''écriture est clôturée');
  perform tests.verifier(
    (select bool_and(donnees is not null) from enregistrements
      where officine_id = tests.x() and cle in ('op-8', 'ec-8')),
    'op-8 et ec-8 restent');
  -- Une version périmée d'une opération clôturée est ignorée, sans refus ni écriture.
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-1","maj":"000000000000001-0000-c","donnees":{"date":"2026-02-11"}}]',
    '[]', 'version périmée sans refus');
  perform tests.verifier(
    (select donnees->>'date' from enregistrements where officine_id = tests.x() and cle = 'op-1') = '2026-02-10',
    'version périmée ignorée');
end
$$;

:en_A
do $$
declare
  seq_cloture bigint;
begin
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-5","maj":"000000000000070-0000-a","donnees":{"date":"2026-03-30"}}]',
    '[{"table":"operations","cle":"op-5","motif":"periode_cloturee"}]', 'la clôture s''impose aussi au propriétaire');
  -- Un lot qui fait avancer la clôture est jugé selon la clôture stockée avant lui.
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-6","maj":"000000000000070-0000-a","donnees":{"date":"2026-04-15"}},
    {"table":"meta","cle":"dateCloture","maj":"000000000000070-0001-a","donnees":{"cle":"dateCloture","valeur":"2026-04-30","maj":"000000000000070-0001-a"}}
  ]', '[]', 'A clôture au 30/04');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"operations","cle":"op-6","maj":"000000000000071-0000-a","donnees":{"date":"2026-05-02"}}]',
    '[{"table":"operations","cle":"op-6","motif":"periode_cloturee"}]', 'la nouvelle clôture s''applique aux lots suivants');

  -- Une date absente ou mal formée ne contourne pas la clôture : changement refusé.
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-d1","maj":"000000000000072-0000-a","donnees":{"montant":1}},
    {"table":"operations","cle":"op-d2","maj":"000000000000072-0000-a","donnees":{"date":"2026-3-05"}},
    {"table":"operations","cle":"op-d3","maj":"000000000000072-0000-a","donnees":{"date":"2026-02-30"}},
    {"table":"operations","cle":"op-d4","maj":"000000000000072-0000-a","donnees":{"date":20260505}}
  ]', '[{"table":"operations","cle":"op-d1","motif":"changement_invalide"},
        {"table":"operations","cle":"op-d2","motif":"changement_invalide"},
        {"table":"operations","cle":"op-d3","motif":"changement_invalide"},
        {"table":"operations","cle":"op-d4","motif":"changement_invalide"}]',
    'opérations sans date valide');
  perform tests.refus_attendu(tests.x(), '[
    {"table":"operations","cle":"op-d5","maj":"000000000000072-0000-a","donnees":{"date":"2026-06-01"}},
    {"table":"ecritures","cle":"ec-d5","maj":"000000000000072-0001-a","donnees":{"operationId":"op-d5"}}
  ]', '[{"table":"operations","cle":"op-d5","motif":"changement_invalide"},
        {"table":"ecritures","cle":"ec-d5","motif":"changement_invalide"}]',
    'écriture sans date : son opération est refusée avec elle');

  -- La clôture ne recule jamais et ne s'efface pas.
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000072-0000-a","donnees":{"cle":"dateCloture","valeur":"31/05/2026"}}
  ]', '[{"table":"meta","cle":"dateCloture","motif":"changement_invalide"}]', 'date de clôture mal formée');
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000072-0001-a","donnees":{"cle":"dateCloture","valeur":"2026-04-15"}}
  ]', '[{"table":"meta","cle":"dateCloture","motif":"changement_invalide"}]', 'clôture plus ancienne refusée');
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000072-0002-a","donnees":null}
  ]', '[{"table":"meta","cle":"dateCloture","motif":"changement_invalide"}]', 'clôture effacée refusée');
  perform tests.verifier(
    not exists (select 1 from enregistrements where cle like '%-d_')
      and (select donnees->>'valeur' from enregistrements
            where officine_id = tests.x() and table_nom = 'meta' and cle = 'dateCloture') = '2026-04-30',
    'rien n''est écrit des changements invalides');
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000072-0003-a","donnees":{"cle":"dateCloture","valeur":"2026-04-30"}}
  ]', '[]', 'clôture égale acceptée');
  perform tests.verifier(
    (select maj from enregistrements where officine_id = tests.x() and table_nom = 'meta' and cle = 'dateCloture')
      = '000000000000072-0003-a',
    'clôture égale enregistrée');
  -- Deux appareils clôturent hors ligne : la date la plus tardive l'emporte, même à maj plus ancien.
  select seq into seq_cloture from enregistrements where officine_id = tests.x() and table_nom = 'meta' and cle = 'dateCloture';
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"dateCloture","maj":"000000000000065-0000-b","donnees":{"cle":"dateCloture","valeur":"2026-05-31","maj":"000000000000065-0000-b"}}
  ]', '[]', 'clôture plus tardive à maj plus ancien acceptée');
  perform tests.verifier(
    (select donnees->>'valeur' = '2026-05-31' and maj = '000000000000072-0003-a'
            and donnees->>'maj' = '000000000000072-0003-a' and seq > seq_cloture
       from enregistrements where officine_id = tests.x() and table_nom = 'meta' and cle = 'dateCloture'),
    'la clôture la plus tardive garde le plus grand maj et reçoit un seq');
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
    seqs = (select array_agg(s order by s) from unnest(seqs) s) and cardinality(seqs) = 14,
    'la lecture par seq renvoie les 14 enregistrements de X dans l''ordre');
end
$$;

-- 10 bis. Immobilisations (migration 0002) ------------------------------------
-- Le registre est réservé au propriétaire et au comptable ; la saisie est refusée.
:en_C
do $$
begin
  perform tests.refus_attendu(tests.x(),
    '[{"table":"immobilisations","cle":"immo-c","maj":"000000000000075-0000-c","donnees":{"libelle":"Frigo","dateAcquisition":"2026-07-01","valeurOrigine":1200000}}]',
    '[{"table":"immobilisations","cle":"immo-c","motif":"role_insuffisant"}]', 'C ne crée pas d''immobilisation');
  perform tests.refus_attendu(tests.x(),
    '[{"table":"immobilisations","cle":"immo-d","maj":"999999999999999-0000-c","donnees":null}]',
    '[{"table":"immobilisations","cle":"immo-d","motif":"role_insuffisant"}]', 'C ne supprime pas d''immobilisation');
end
$$;

:en_D
do $$
begin
  perform tests.refus_attendu(tests.x(), '[
    {"table":"immobilisations","cle":"immo-d","maj":"000000000000076-0000-d","donnees":{"id":"immo-d","libelle":"Frigo","compte":"2441","dateAcquisition":"2026-07-01","valeurOrigine":1200000,"dureeAnnees":5}},
    {"table":"ecritures","cle":"acq-immo-d","maj":"000000000000076-0000-d","donnees":{"date":"2026-07-01","operationId":null,"journal":"OD"}}
  ]', '[]', 'D enregistre une immobilisation et son écriture d''acquisition');
  perform tests.verifier(
    (select (donnees->>'valeurOrigine')::int = 1200000 and auteur = auth.uid() from enregistrements
      where officine_id = tests.x() and table_nom = 'immobilisations' and cle = 'immo-d'),
    'l''immobilisation de D est stockée');
  perform tests.refus_attendu(tests.x(), '[
    {"table":"immobilisations","cle":"v0","maj":"000000000000076-0001-d","donnees":{"dateAcquisition":"2026-07-01","valeurOrigine":0}},
    {"table":"immobilisations","cle":"vdec","maj":"000000000000076-0001-d","donnees":{"dateAcquisition":"2026-07-01","valeurOrigine":10.5}},
    {"table":"immobilisations","cle":"vtexte","maj":"000000000000076-0001-d","donnees":{"dateAcquisition":"2026-07-01","valeurOrigine":"1000"}},
    {"table":"immobilisations","cle":"vabs","maj":"000000000000076-0001-d","donnees":{"dateAcquisition":"2026-07-01"}},
    {"table":"immobilisations","cle":"dmal","maj":"000000000000076-0001-d","donnees":{"dateAcquisition":"2026-02-30","valeurOrigine":1000}},
    {"table":"immobilisations","cle":"dabs","maj":"000000000000076-0001-d","donnees":{"valeurOrigine":1000}}
  ]', '[
    {"table":"immobilisations","cle":"v0","motif":"changement_invalide"},
    {"table":"immobilisations","cle":"vdec","motif":"changement_invalide"},
    {"table":"immobilisations","cle":"vtexte","motif":"changement_invalide"},
    {"table":"immobilisations","cle":"vabs","motif":"changement_invalide"},
    {"table":"immobilisations","cle":"dmal","motif":"changement_invalide"},
    {"table":"immobilisations","cle":"dabs","motif":"changement_invalide"}
  ]', 'valeur d''origine entière positive et date d''acquisition valide exigées');
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = tests.x() and table_nom = 'immobilisations') = 1,
    'rien n''est écrit des immobilisations invalides');
end
$$;

:en_A
do $$
begin
  perform tests.refus_attendu(tests.x(),
    '[{"table":"immobilisations","cle":"immo-d","maj":"000000000000077-0000-a","donnees":null}]',
    '[]', 'A supprime une immobilisation');
  perform tests.verifier(
    (select donnees is null from enregistrements
      where officine_id = tests.x() and table_nom = 'immobilisations' and cle = 'immo-d'),
    'la suppression de A est enregistrée');
end
$$;

-- 10 ter. Chiffres N-1 saisis (meta n1:<année>) ------------------------------
-- Acceptés du comptable et du propriétaire (la saisie est refusée, section 4).
:en_D
do $$
begin
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"n1:2026","maj":"000000000000090-0000-d","donnees":{"cle":"n1:2026","valeur":{"TA":40000000,"RB":-500000}}}
  ]', '[]', 'D saisit des chiffres N-1');
  perform tests.verifier(
    (select donnees->'valeur' = '{"TA":40000000,"RB":-500000}'::jsonb and donnees->>'maj' = '000000000000090-0000-d'
       from enregistrements where officine_id = tests.x() and table_nom = 'meta' and cle = 'n1:2026'),
    'chiffres N-1 de D stockés');
end
$$;

:en_A
do $$
begin
  perform tests.refus_attendu(tests.x(), '[
    {"table":"meta","cle":"n1:2026","maj":"000000000000090-0001-a","donnees":{"cle":"n1:2026","valeur":{"TA":41000000}}}
  ]', '[]', 'A corrige les chiffres N-1');
  perform tests.verifier(
    (select donnees->'valeur' = '{"TA":41000000}'::jsonb
       from enregistrements where officine_id = tests.x() and table_nom = 'meta' and cle = 'n1:2026'),
    'chiffres N-1 de A stockés');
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
