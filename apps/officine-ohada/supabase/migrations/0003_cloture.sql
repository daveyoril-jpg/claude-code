-- Officine OHADA : clôture d'exercice (plan 3).
--
-- Les écritures générées par la clôture (identifiants cl-<année>-… et
-- an-<année>) sont écrites une seule fois : si un enregistrement de même clé
-- existe déjà (données ou suppression), un changement différent est refusé
-- (periode_cloturee) ; le renvoi à l'identique (même maj) est ignoré. Les
-- clôtures concurrentes de deux appareils convergent ainsi vers la première
-- reçue. Contrat inchangé (refus par changement, refus de groupe, voir 0001).

-- envoyer_changements : reprise de 0002 avec la règle ci-dessus ; « create or
-- replace » conserve les droits d'exécution accordés en 0001.
create or replace function public.envoyer_changements(officine uuid, changements jsonb) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  appelant uuid := auth.uid();
  role_membre text;
  date_cloture text;
  nb int;
  i int;
  changement jsonb;
  t text;
  k text;
  m text;
  d jsonb;
  motif text;
  ignore boolean;
  existe boolean;
  stocke enregistrements%rowtype;
  -- Par changement (indice 1..nb) : motif de refus, groupe, à écrire, maj retenu.
  motifs text[] := '{}';
  groupes text[] := '{}';
  a_ecrire boolean[] := '{}';
  majs text[] := '{}';
  groupes_refuses jsonb := '{}';
  refus jsonb := '[]';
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

  -- 1. Décision pour chaque changement, sans rien écrire.
  nb := pg_catalog.jsonb_array_length(changements);
  for i in 1 .. nb loop
    changement := changements->(i - 1);
    t := changement->>'table';
    k := changement->>'cle';
    m := changement->>'maj';
    d := changement->'donnees';
    if pg_catalog.jsonb_typeof(d) = 'null' then
      d := null;
    end if;
    motif := null;
    ignore := false;
    existe := false;
    stocke := null;

    if t is null or t not in ('parametres', 'comptes', 'categories', 'operations', 'ecritures', 'immobilisations', 'meta')
       or k is null or m is null or m !~ '^[0-9]{15}-[0-9]{4}-.+$' then
      motif := 'changement_invalide';
    else
      select * into stocke from enregistrements e
       where e.officine_id = envoyer_changements.officine and e.table_nom = t and e.cle = k;
      existe := found;
    end if;

    groupes[i] := case
      when t = 'operations' then k
      when t = 'ecritures' and d is null then stocke.donnees->>'operationId'
      when t = 'ecritures' then d->>'operationId'
    end;
    majs[i] := m;

    if motif is null and role_membre = 'saisie' then
      if t not in ('operations', 'ecritures') then
        motif := 'role_insuffisant';
      elsif t = 'ecritures' and d is not null and d->>'operationId' is null then
        motif := 'role_insuffisant'; -- écriture sans opération (bilan d'ouverture)
      elsif t = 'ecritures' and d is not null and existe and stocke.donnees->>'operationId' is null then
        motif := 'role_insuffisant'; -- ne remplace pas une écriture sans opération stockée
      elsif t = 'ecritures' and d is null then
        if not existe then
          ignore := true; -- rien à supprimer : sans effet
        elsif stocke.donnees->>'operationId' is null then
          motif := 'role_insuffisant';
        end if;
      end if;
    end if;

    -- Une date absente ou mal formée contournerait la clôture.
    if motif is null and d is not null and t in ('operations', 'ecritures')
       and not prive.date_iso_valide(d->>'date') then
      motif := 'changement_invalide';
    end if;
    if motif is null and t = 'meta' and k = 'dateCloture'
       and (d is null or not prive.date_iso_valide(d->>'valeur')) then
      motif := 'changement_invalide';
    end if;
    -- Immobilisation : valeur d'origine entière strictement positive et date
    -- d'acquisition valide (le case évite de convertir une valeur non numérique).
    if motif is null and d is not null and t = 'immobilisations'
       and not (coalesce(case when pg_catalog.jsonb_typeof(d->'valeurOrigine') = 'number'
                              then (d->'valeurOrigine')::numeric > 0
                                   and (d->'valeurOrigine')::numeric % 1 = 0
                         end, false)
                and prive.date_iso_valide(d->>'dateAcquisition')) then
      motif := 'changement_invalide';
    end if;

    -- Écritures de clôture (cl-…) et à-nouveaux (an-…) : écrites une seule fois.
    -- Deux appareils qui clôturent le même exercice : le premier arrivé fait foi,
    -- l'autre reçoit periode_cloturee et reprend la version du serveur. Le renvoi
    -- de la version déjà stockée (même maj) est sans effet.
    if motif is null and not ignore and t = 'ecritures' and existe
       and (k like 'an-%' or k like 'cl-%') then
      if m = stocke.maj then
        ignore := true;
      else
        motif := 'periode_cloturee';
      end if;
    end if;

    if motif is null and not ignore then
      if t = 'meta' and k = 'dateCloture' and existe and stocke.donnees is not null then
        if (d->>'valeur') collate "C" < (stocke.donnees->>'valeur') collate "C" then
          -- Une clôture ne recule pas ; une version périmée est simplement ignorée.
          if m collate "C" > stocke.maj collate "C" then
            motif := 'changement_invalide';
          else
            ignore := true;
          end if;
        elsif m collate "C" <= stocke.maj collate "C" then
          if (d->>'valeur') collate "C" > (stocke.donnees->>'valeur') collate "C" then
            majs[i] := stocke.maj; -- date plus tardive à maj plus ancien
          else
            ignore := true;
          end if;
        end if;
      elsif existe and m collate "C" <= stocke.maj collate "C" then
        ignore := true; -- version plus ancienne ou égale : ignorée
      end if;
    end if;

    if motif is null and not ignore and t in ('operations', 'ecritures') and date_cloture is not null then
      if (existe and (stocke.donnees->>'date') collate "C" <= date_cloture collate "C")
         or (d->>'date') collate "C" <= date_cloture collate "C" then
        motif := 'periode_cloturee';
      end if;
    end if;

    motifs[i] := motif;
    a_ecrire[i] := motif is null and not ignore;
    if motif is not null and groupes[i] is not null and not groupes_refuses ? groupes[i] then
      groupes_refuses := groupes_refuses || pg_catalog.jsonb_build_object(groupes[i], motif);
    end if;
  end loop;

  -- 2. Refus de groupe, puis écriture des changements acceptés.
  for i in 1 .. nb loop
    changement := changements->(i - 1);
    if motifs[i] is null and groupes[i] is not null and groupes_refuses ? groupes[i] then
      motifs[i] := groupes_refuses->>groupes[i];
    end if;
    if motifs[i] is not null then
      refus := refus || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'table', changement->>'table', 'cle', changement->>'cle', 'motif', motifs[i]));
      continue;
    end if;
    if not a_ecrire[i] then
      continue;
    end if;
    t := changement->>'table';
    d := changement->'donnees';
    if pg_catalog.jsonb_typeof(d) = 'null' then
      d := null;
    elsif t = 'meta' then
      d := pg_catalog.jsonb_set(d, '{maj}', pg_catalog.to_jsonb(majs[i]));
    end if;
    -- La condition protège d'un même enregistrement présent deux fois dans le lot.
    insert into enregistrements as e (officine_id, table_nom, cle, maj, donnees, seq, auteur)
    values (envoyer_changements.officine, t, changement->>'cle', majs[i], d,
            pg_catalog.nextval('public.enregistrements_seq'), appelant)
    on conflict (officine_id, table_nom, cle) do update
      set maj = excluded.maj, donnees = excluded.donnees, seq = excluded.seq, auteur = excluded.auteur
      where e.maj collate "C" < excluded.maj collate "C"
         or (e.table_nom = 'meta' and e.cle = 'dateCloture'
             and (excluded.donnees->>'valeur') collate "C" > (e.donnees->>'valeur') collate "C");
  end loop;
  return refus;
end
$$;
