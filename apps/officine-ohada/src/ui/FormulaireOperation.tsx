import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { ErreurSaisie } from '../domain/ecritures';
import { lireDate, lireMontant } from '../domain/montant';
import type { Categorie, ModePaiement, Operation, TypeOperation } from '../domain/types';

export const LIBELLES_TYPES: Record<TypeOperation, string> = {
  achat: 'Achat',
  vente_jour: 'Ventes du jour',
  depense: 'Dépense / charge',
  apport_exploitant: 'Apport de l\'exploitant',
  prelevement_exploitant: 'Prélèvement de l\'exploitant',
  vente_credit: 'Vente à crédit',
  reglement_fournisseur: 'Règlement fournisseur',
  encaissement_client: 'Encaissement client',
};

export const TYPES_AUTRES: TypeOperation[] = [
  'apport_exploitant', 'prelevement_exploitant', 'vente_credit', 'reglement_fournisseur', 'encaissement_client',
];

export function aujourdhui(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface Props {
  type: TypeOperation;
  /** Types proposés dans une liste ; absent = le type est fixe. */
  typesChoisissables?: TypeOperation[];
  /** Opération à modifier ; absente = nouvelle saisie. */
  initiale?: Operation;
  dateInitiale?: string;
  onEnregistre: (op: Operation) => void;
  onAnnuler?: () => void;
}

const texteMontant = (n: number) => String(n);

/** Mode « espèces » (ou, à défaut, le premier mode) : reçoit le reste d'une répartition. */
const modeReste = (modes: ModePaiement[]) => (modes.find((m) => m.id === 'especes') ?? modes[0])?.id;

export function FormulaireOperation({ type: typeInitial, typesChoisissables, initiale, dateInitiale, onEnregistre, onAnnuler }: Props) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [categories, setCategories] = useState<Categorie[]>([]);
  const [modes, setModes] = useState<ModePaiement[]>([]);
  const [type, setType] = useState<TypeOperation>(initiale?.type ?? typeInitial);
  const [date, setDate] = useState(initiale?.date ?? dateInitiale ?? aujourdhui());
  const [categorieId, setCategorieId] = useState(initiale?.categorieId ?? '');
  const [libelle, setLibelle] = useState(initiale?.libelle ?? '');
  const [montant, setMontant] = useState(initiale ? texteMontant(initiale.montantTTC) : '');
  const [parMode, setParMode] = useState<Record<string, string>>({});
  const [aCredit, setACredit] = useState(!!initiale && initiale.repartition.length === 0);
  const [modeUnique, setModeUnique] = useState(initiale?.repartition[0]?.modeId ?? '');
  const [tiers, setTiers] = useState(initiale?.tiers ?? '');
  const [erreur, setErreur] = useState('');
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    let actif = true;
    Promise.all([depot.categories(), depot.parametres()]).then(([cats, p]) => {
      if (!actif) return;
      setCategories(cats);
      setModes(p.modesPaiement);
      setModeUnique((m) => m || modeReste(p.modesPaiement) || '');
      if (initiale?.type === 'vente_jour') {
        setParMode(Object.fromEntries(initiale.repartition.map((r) => [r.modeId, texteMontant(r.montant)])));
      }
    });
    return () => { actif = false; };
  }, [depot, initiale]);

  const categoriesDuType = useMemo(() => categories.filter((c) => c.type === type), [categories, type]);
  useEffect(() => {
    if (categoriesDuType.length > 0 && !categoriesDuType.some((c) => c.id === categorieId)) {
      setCategorieId(categoriesDuType[0].id);
    }
  }, [categoriesDuType, categorieId]);

  const venteJour = type === 'vente_jour';
  const creditPossible = type === 'achat' || type === 'depense';
  const credit = type === 'vente_credit' || (creditPossible && aCredit);
  const tiersAffiche = credit || type === 'reglement_fournisseur' || type === 'encaissement_client';
  const etiquetteTiers = type === 'vente_credit' || type === 'encaissement_client' ? 'Client' : 'Fournisseur';
  const idReste = modeReste(modes);

  /** Recalcule les espèces : total moins la somme des autres modes (jamais négatif). */
  function avecReste(total: string, autres: Record<string, string>): Record<string, string> {
    const t = lireMontant(total);
    if (t === null || !idReste) return autres;
    const sommeAutres = modes
      .filter((m) => m.id !== idReste)
      .reduce((s, m) => s + (lireMontant(autres[m.id] ?? '') ?? 0), 0);
    return { ...autres, [idReste]: texteMontant(Math.max(0, t - sommeAutres)) };
  }

  function changerMontant(v: string) {
    setMontant(v);
    if (venteJour) setParMode((p) => avecReste(v, p));
  }

  function changerMode(id: string, v: string) {
    setParMode((p) => (id === idReste ? { ...p, [id]: v } : avecReste(montant, { ...p, [id]: v })));
  }

  function changerType(t: TypeOperation) {
    setType(t);
    setErreur('');
  }

  function repartition(total: number): Operation['repartition'] {
    if (credit) return [];
    if (venteJour) {
      return modes
        .map((m) => ({ modeId: m.id, montant: lireMontant(parMode[m.id] ?? '') ?? 0 }))
        .filter((r) => r.montant !== 0);
    }
    return [{ modeId: modeUnique, montant: total }];
  }

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    const dateIso = lireDate(date);
    if (!dateIso) return setErreur('Indiquez une date valide.');
    const total = lireMontant(montant);
    if (total === null) return setErreur('Indiquez un montant entier, par exemple 1 250 000.');
    if (venteJour) {
      for (const m of modes) {
        const texte = (parMode[m.id] ?? '').trim();
        if (texte !== '' && lireMontant(texte) === null) return setErreur(`Montant invalide pour ${m.libelle}.`);
      }
    }
    const categorie = categoriesDuType.find((c) => c.id === categorieId);
    const saisie: Omit<Operation, 'id'> = {
      date: dateIso,
      type,
      categorieId,
      libelle: libelle.trim() || (venteJour ? 'Ventes du jour' : categorie?.libelle ?? LIBELLES_TYPES[type]),
      montantTTC: total,
      repartition: repartition(total),
      source: initiale?.source ?? 'saisie',
      ...(tiersAffiche && tiers.trim() ? { tiers: tiers.trim() } : {}),
      ...(initiale?.empreinteImport ? { empreinteImport: initiale.empreinteImport } : {}),
    };
    setEnCours(true);
    try {
      let op: Operation;
      if (initiale) {
        op = { ...saisie, id: initiale.id };
        await depot.modifierOperation(op);
      } else {
        op = await depot.ajouterOperation(saisie);
      }
      rafraichir();
      onEnregistre(op);
    } catch (err) {
      setErreur(err instanceof ErreurSaisie ? err.message : 'Enregistrement impossible. Réessayez.');
    } finally {
      setEnCours(false);
    }
  }

  return (
    <form className="carte formulaire" onSubmit={enregistrer} noValidate>
      {typesChoisissables && (
        <label className="champ">
          <span>Type d'opération</span>
          <select value={type} onChange={(e) => changerType(e.target.value as TypeOperation)}>
            {typesChoisissables.map((t) => <option key={t} value={t}>{LIBELLES_TYPES[t]}</option>)}
          </select>
        </label>
      )}
      <label className="champ">
        <span>Date</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="champ">
        <span>Catégorie</span>
        <select value={categorieId} onChange={(e) => setCategorieId(e.target.value)}>
          {categoriesDuType.map((c) => <option key={c.id} value={c.id}>{c.libelle}</option>)}
        </select>
      </label>
      <label className="champ">
        <span>Libellé</span>
        <input type="text" value={libelle} onChange={(e) => setLibelle(e.target.value)} placeholder={venteJour ? 'Ventes du jour' : ''} />
      </label>
      <label className="champ">
        <span>Montant total (FCFA)</span>
        <input type="text" inputMode="numeric" value={montant} onChange={(e) => changerMontant(e.target.value)} />
      </label>

      {venteJour && (
        <fieldset className="champ">
          <legend>Répartition par mode de paiement</legend>
          {modes.map((m) => (
            <label key={m.id} className="champ">
              <span>{m.libelle}</span>
              <input
                type="text" inputMode="numeric" value={parMode[m.id] ?? ''}
                onChange={(e) => changerMode(m.id, e.target.value)}
              />
            </label>
          ))}
        </fieldset>
      )}

      {creditPossible && (
        <fieldset className="champ choix">
          <legend>Règlement</legend>
          <label><input type="radio" name="reglement" checked={!aCredit} onChange={() => setACredit(false)} /> Payé</label>
          <label><input type="radio" name="reglement" checked={aCredit} onChange={() => setACredit(true)} /> À crédit</label>
        </fieldset>
      )}

      {!venteJour && !credit && (
        <label className="champ">
          <span>{type === 'achat' || type === 'depense' ? 'Payé par' : 'Mode de paiement'}</span>
          <select value={modeUnique} onChange={(e) => setModeUnique(e.target.value)}>
            {modes.map((m) => <option key={m.id} value={m.id}>{m.libelle}</option>)}
          </select>
        </label>
      )}

      {tiersAffiche && (
        <label className="champ">
          <span>{etiquetteTiers}{credit ? ' (obligatoire)' : ''}</span>
          <input type="text" value={tiers} onChange={(e) => setTiers(e.target.value)} />
        </label>
      )}

      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      <div className="actions">
        <button type="submit" className="bouton" disabled={enCours}>Enregistrer</button>
        {onAnnuler && <button type="button" className="bouton secondaire" onClick={onAnnuler}>Annuler</button>}
      </div>
    </form>
  );
}
