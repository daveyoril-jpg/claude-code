-- Tests de la clôture d'exercice (0003) : écritures cl-… et an-… écrites une
-- seule fois. Utilise les outils du schéma tests créés par rls.test.sql.

set client_min_messages = warning;
reset role;
reset request.jwt.claim.sub;

insert into auth.users (id, email) values ('ffffffff-ffff-4fff-8fff-ffffffffffff', 'f@test');
create function tests.z() returns uuid language sql stable
as $$ select current_setting('tests.z')::uuid $$;
grant execute on function tests.z() to authenticated;

\set en_admin 'reset role; reset request.jwt.claim.sub;'
\set en_F 'reset role; set role authenticated; set request.jwt.claim.sub = ''ffffffff-ffff-4fff-8fff-ffffffffffff'';'

:en_F
do $$
declare
  z uuid;
begin
  z := creer_officine('Pharmacie de la Clôture');
  perform set_config('tests.z', z::text, false);

  -- Premier envoi des écritures de clôture et des à-nouveaux : accepté.
  perform tests.refus_attendu(z, '[
    {"table":"ecritures","cle":"cl-2026-stock-sf","maj":"000000000000100-0000-f","donnees":{"date":"2026-12-31","operationId":null,"journal":"OD"}},
    {"table":"ecritures","cle":"an-2027","maj":"000000000000100-0000-f","donnees":{"date":"2027-01-01","operationId":null,"journal":"AN","libelle":"premier"}},
    {"table":"meta","cle":"dateCloture","maj":"000000000000100-0000-f","donnees":{"cle":"dateCloture","valeur":"2026-12-31"}}
  ]', '[]', 'première clôture acceptée');
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = z and table_nom = 'ecritures') = 2,
    'cl-2026-stock-sf et an-2027 stockées');

  -- Renvoi à l'identique (même maj) : sans effet, sans refus.
  perform tests.refus_attendu(z, '[
    {"table":"ecritures","cle":"an-2027","maj":"000000000000100-0000-f","donnees":{"date":"2027-01-01","operationId":null,"journal":"AN","libelle":"premier"}}
  ]', '[]', 'renvoi identique de an-2027 ignoré');

  -- Seconde écriture de an-2027 (autre appareil, maj plus récent) : refusée.
  perform tests.refus_attendu(z, '[
    {"table":"ecritures","cle":"an-2027","maj":"000000000000200-0000-g","donnees":{"date":"2027-01-01","operationId":null,"journal":"AN","libelle":"second"}}
  ]', '[{"table":"ecritures","cle":"an-2027","motif":"periode_cloturee"}]', 'seconde écriture de an-2027 refusée');
  -- Suppression : refusée aussi.
  perform tests.refus_attendu(z, '[
    {"table":"ecritures","cle":"an-2027","maj":"000000000000201-0000-g","donnees":null}
  ]', '[{"table":"ecritures","cle":"an-2027","motif":"periode_cloturee"}]', 'suppression de an-2027 refusée');
  perform tests.verifier(
    (select donnees->>'libelle' from enregistrements
      where officine_id = z and table_nom = 'ecritures' and cle = 'an-2027') = 'premier',
    'an-2027 du premier appareil conservée');

  -- Écriture de clôture d'un autre appareil après la clôture stockée : verrou de période.
  perform tests.refus_attendu(z, '[
    {"table":"ecritures","cle":"cl-2026-stock-si","maj":"000000000000200-0001-g","donnees":{"date":"2026-12-31","operationId":null,"journal":"OD"}},
    {"table":"ecritures","cle":"cl-2026-stock-sf","maj":"000000000000200-0002-g","donnees":{"date":"2026-12-31","operationId":null,"journal":"OD"}}
  ]', '[{"table":"ecritures","cle":"cl-2026-stock-si","motif":"periode_cloturee"},
        {"table":"ecritures","cle":"cl-2026-stock-sf","motif":"periode_cloturee"}]',
    'écritures de clôture refusées après la clôture');
  perform tests.verifier(
    (select count(*) from enregistrements where officine_id = z and table_nom = 'ecritures') = 2,
    'rien de plus n''est écrit');

end
$$;

-- Une suppression déjà stockée (pierre tombale) bloque aussi une nouvelle version.
:en_admin
insert into enregistrements (officine_id, table_nom, cle, maj, donnees, seq, auteur)
values (current_setting('tests.z')::uuid, 'ecritures', 'an-2099', '000000000000300-0000-f', null,
        nextval('public.enregistrements_seq'), 'ffffffff-ffff-4fff-8fff-ffffffffffff');

:en_F
do $$
begin
  perform tests.refus_attendu(tests.z(), '[
    {"table":"ecritures","cle":"an-2099","maj":"000000000000301-0000-f","donnees":{"date":"2099-01-01","operationId":null,"journal":"AN"}}
  ]', '[{"table":"ecritures","cle":"an-2099","motif":"periode_cloturee"}]', 'an-2099 supprimée ne se réécrit pas');
end
$$;

reset role;
\echo 'TESTS SQL DE CLÔTURE : OK'
