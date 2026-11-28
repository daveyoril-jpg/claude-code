import { ErreurSaisie, genererEcriture } from '../domain/ecritures';
import { lireDate, lireMontant } from '../domain/montant';
import { parametresParDefaut } from '../domain/parametres';
import type { Categorie, ModePaiement, Operation, Parametres, TypeOperation } from '../domain/types';
import type { Cellule } from './lecture';

export type ChampFixe = 'date' | 'libelle' | 'type' | 'categorie' | 'montant' | 'fournisseur';
/** Champ fixe, ou `mode:<id>` pour la colonne d'un mode de paiement de parametres.modesPaiement. */
export type ChampImport = ChampFixe | `mode:${string}`;
export type Correspondance = Partial<Record<ChampImport, number>>;

export const champMode = (modeId: string): ChampImport => `mode:${modeId}`;
const modeDuChamp = (champ: string): string | null => (champ.startsWith('mode:') ? champ.slice(5) : null);

export interface ResultatImport {
  valides: Omit<Operation, 'id'>[];
  /** Numéro de ligne Excel (en-tête = ligne 1) de chaque entrée de `valides`, dans le même ordre. */
  lignesValides: number[];
  erreurs: { ligne: number; message: string }[];
  doublons: number[];
}

const MOTS_VIDES = new Set(['de', 'd', 'des', 'du', 'la', 'le', 'les', 'l']);

/** Minuscules, sans accents, sans articles, pluriels retirés, espaces réduits. */
function normaliser(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((m) => m && !MOTS_VIDES.has(m))
    .map((m) => m.replace(/s$/, ''))
    .join(' ');
}

const AVANT_PAIEMENT: [ChampFixe, RegExp][] = [
  ['date', /^date/],
  ['libelle', /^(libelle|designation|description|intitule|objet)/],
  ['categorie', /^categor/],
  ['type', /^(type|nature)/],
];
// Les colonnes de paiement passent avant « montant » : « Total espèces » n'est pas le total.
const APRES_PAIEMENT: [ChampFixe, RegExp][] = [
  ['montant', /^(montant|total|ttc)/],
  ['fournisseur', /^(fournisseur|grossiste)/],
];

/** Autres mots reconnus pour les modes fournis par défaut (le libellé et l'id restent la règle générale). */
const SYNONYMES_MODE: Record<string, string[]> = {
  especes: ['cash', 'caisse'],
  airtel: ['mobile money'],
  banque: ['virement', 'cheque'],
};

/** Vrai si les mots normalisés de `motif` apparaissent, à la suite, dans l'en-tête normalisé. */
const contient = (entete: string, motif: string) => motif !== '' && ` ${entete} `.includes(` ${motif} `);

function modeReconnu(entete: string, mode: ModePaiement): boolean {
  return [mode.libelle, mode.id, ...(SYNONYMES_MODE[mode.id] ?? [])].some((m) => contient(entete, normaliser(m)));
}

export function devinerCorrespondance(
  entetes: string[],
  modes: ModePaiement[] = parametresParDefaut(2000).modesPaiement,
): Correspondance {
  const corr: Correspondance = {};
  entetes.forEach((e, i) => {
    const n = normaliser(e);
    const libre = (champ: ChampImport) => corr[champ] === undefined;
    const fixe = (motifs: [ChampFixe, RegExp][]) => motifs.find(([champ, motif]) => libre(champ) && motif.test(n))?.[0];
    const mode = modes.find((m) => libre(champMode(m.id)) && modeReconnu(n, m));
    const champ = fixe(AVANT_PAIEMENT) ?? (mode ? champMode(mode.id) : undefined) ?? fixe(APRES_PAIEMENT);
    if (champ) corr[champ] = i;
  });
  return corr;
}

const ANCIENNES_CLES: Record<string, ChampImport> = { especes: 'mode:especes', airtel: 'mode:airtel', banque: 'mode:banque' };

/**
 * Correspondance mémorisée, remise à jour : anciennes clés especes/airtel/banque renommées en `mode:<id>`,
 * colonnes de modes de paiement supprimés depuis retirées (elles n'ont plus de liste de choix).
 */
export function migrerCorrespondance(c: Record<string, number>, modes: ModePaiement[]): Correspondance {
  return Object.fromEntries(
    Object.entries(c)
      .map(([cle, i]) => [ANCIENNES_CLES[cle] ?? cle, i] as const)
      .filter(([cle]) => { const id = modeDuChamp(cle); return id === null || modes.some((m) => m.id === id); }),
  );
}

/** Empreinte cyrb53 (53 bits, hexadécimale) : stable d'un import à l'autre. */
function hacher(texte: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < texte.length; i++) {
    const c = texte.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** `rang` : n-ième occurrence de la même opération dans le fichier (deux lignes identiques restent distinctes). */
export function empreinteImport(date: string, libelle: string, montant: number, categorieId: string, rang = 1): string {
  return hacher(`${date}|${libelle}|${montant}|${categorieId}|#${rang}`);
}

const TYPE_PAR_MOT: Record<string, TypeOperation> = {
  achat: 'achat',
  vente: 'vente_jour',
  depense: 'depense',
};

const vide = (v: Cellule | undefined): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

function texte(v: Cellule | undefined): string {
  return vide(v) ? '' : String(v).trim();
}

export function convertirLignes(
  lignes: Cellule[][],
  corr: Correspondance,
  ref: { categories: Categorie[]; parametres: Parametres; dejaImportees: Set<string> },
): ResultatImport {
  const res: ResultatImport = { valides: [], lignesValides: [], erreurs: [], doublons: [] };
  const occurrences = new Map<string, number>();
  const cell = (l: Cellule[], champ: ChampImport): Cellule | undefined =>
    corr[champ] === undefined ? undefined : l[corr[champ]!];
  const modes = ref.parametres.modesPaiement;
  const ordreMode = (id: string) => { const r = modes.findIndex((m) => m.id === id); return r < 0 ? modes.length : r; };
  // Colonnes de paiement dans l'ordre des modes ; un mode supprimé depuis est signalé par genererEcriture.
  const modesImportes = Object.keys(corr)
    .map(modeDuChamp)
    .filter((id): id is string => id !== null)
    .sort((a, b) => ordreMode(a) - ordreMode(b));
  const modeParDefaut = (modes.find((m) => m.id === 'especes') ?? modes[0])?.id;

  lignes.forEach((l, i) => {
    if (l.every(vide)) return;
    const ligne = i + 2;
    const erreur = (message: string) => res.erreurs.push({ ligne, message });

    const brutDate = cell(l, 'date');
    const date = vide(brutDate) ? null : lireDate(brutDate as string | number);
    if (!date) return erreur(`Date illisible : ${texte(brutDate) || '(vide)'}`);

    // Catégorie : colonne catégorie, sinon type -> première catégorie de ce type.
    let categorie: Categorie | undefined;
    const brutCat = texte(cell(l, 'categorie'));
    if (corr.categorie !== undefined) {
      const n = normaliser(brutCat);
      categorie = ref.categories.find((c) => normaliser(c.id) === n || normaliser(c.libelle) === n);
      if (!categorie) return erreur(`Catégorie inconnue : ${brutCat}`);
    } else {
      const brutType = texte(cell(l, 'type'));
      const type = TYPE_PAR_MOT[normaliser(brutType)];
      categorie = type ? ref.categories.find((c) => c.type === type) : undefined;
      if (!categorie) return erreur(brutType ? `Type inconnu : ${brutType}` : 'Catégorie ou type manquant');
    }

    const brutMontant = cell(l, 'montant');
    const montant = vide(brutMontant) ? null : lireMontant(brutMontant as string | number);
    if (montant === null) return erreur(`Montant illisible : ${texte(brutMontant) || '(vide)'}`);

    const fournisseur = texte(cell(l, 'fournisseur'));
    const repartition: { modeId: string; montant: number }[] = [];
    for (const modeId of modesImportes) {
      const brut = cell(l, champMode(modeId));
      if (vide(brut)) continue;
      const m = lireMontant(brut as string | number);
      if (m === null) return erreur(`Montant illisible (${modes.find((x) => x.id === modeId)?.libelle ?? modeId}) : ${texte(brut)}`);
      if (m !== 0) repartition.push({ modeId, montant: m });
    }
    const aCredit = repartition.length === 0 && fournisseur !== '' && (categorie.type === 'achat' || categorie.type === 'depense');
    if (repartition.length === 0 && !aCredit && categorie.type !== 'vente_credit') {
      if (!modeParDefaut) return erreur('Aucun mode de paiement défini dans les paramètres.');
      repartition.push({ modeId: modeParDefaut, montant });
    }

    const libelle = texte(cell(l, 'libelle')) || categorie.libelle;
    const operation: Omit<Operation, 'id'> = {
      date,
      type: categorie.type,
      categorieId: categorie.id,
      libelle,
      montantTTC: montant,
      repartition,
      ...(fournisseur ? { tiers: fournisseur } : {}),
      source: 'import',
    };
    const base = `${date}|${libelle}|${montant}|${categorie.id}`;
    const rang = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, rang);
    operation.empreinteImport = empreinteImport(date, libelle, montant, categorie.id, rang);

    try {
      genererEcriture({ id: 'import', ...operation }, ref);
    } catch (e) {
      if (e instanceof ErreurSaisie) return erreur(e.message);
      throw e;
    }
    if (ref.dejaImportees.has(operation.empreinteImport!)) {
      res.doublons.push(ligne);
      return;
    }
    res.valides.push(operation);
    res.lignesValides.push(ligne);
  });
  return res;
}
