import { ErreurSaisie, genererEcriture } from '../domain/ecritures';
import { lireDate, lireMontant } from '../domain/montant';
import type { Categorie, Operation, Parametres, TypeOperation } from '../domain/types';
import type { Cellule } from './lecture';

export type ChampImport = 'date' | 'libelle' | 'type' | 'categorie' | 'montant' | 'especes' | 'airtel' | 'banque' | 'fournisseur';
export type Correspondance = Partial<Record<ChampImport, number>>;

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
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((m) => m && !MOTS_VIDES.has(m))
    .map((m) => m.replace(/s$/, ''))
    .join(' ');
}

const MOTIFS: [ChampImport, RegExp][] = [
  ['date', /^date/],
  ['libelle', /^(libelle|designation|description|intitule|objet)/],
  ['categorie', /^categor/],
  ['type', /^(type|nature)/],
  // Les colonnes de paiement passent avant « montant » : « Total espèces » n'est pas le total.
  ['especes', /espece|cash|caisse/],
  ['airtel', /airtel|mobile money/],
  ['banque', /banque|virement|cheque/],
  ['montant', /^(montant|total|ttc)/],
  ['fournisseur', /^(fournisseur|grossiste)/],
];

export function devinerCorrespondance(entetes: string[]): Correspondance {
  const corr: Correspondance = {};
  entetes.forEach((e, i) => {
    const n = normaliser(e);
    const trouve = MOTIFS.find(([champ, motif]) => corr[champ] === undefined && motif.test(n));
    if (trouve) corr[trouve[0]] = i;
  });
  return corr;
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
    for (const modeId of ['especes', 'airtel', 'banque'] as const) {
      const brut = cell(l, modeId);
      if (vide(brut)) continue;
      const m = lireMontant(brut as string | number);
      if (m === null) return erreur(`Montant illisible (${modeId}) : ${texte(brut)}`);
      if (m !== 0) repartition.push({ modeId, montant: m });
    }
    const aCredit = repartition.length === 0 && fournisseur !== '' && (categorie.type === 'achat' || categorie.type === 'depense');
    if (repartition.length === 0 && !aCredit && categorie.type !== 'vente_credit') {
      repartition.push({ modeId: 'especes', montant });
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
