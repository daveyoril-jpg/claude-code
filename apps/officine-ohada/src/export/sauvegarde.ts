import * as XLSX from 'xlsx';
import type { Depot, DonneesDepot, DonneesImportees } from '../data/depot';
import { ErreurSaisie, estEquilibree } from '../domain/ecritures';
import type { Ecriture, Immobilisation, Operation } from '../domain/types';
import { versClasseur } from './excel';

const VERSION_FORMAT = 1;
const CLE_FORMAT = 'formatSauvegarde';

type Ligne = Record<string, unknown>;
type Table = Exclude<keyof DonneesDepot, 'meta'>;

/** Colonnes stockées en texte JSON ; les autres champs sont des cellules simples. */
const COLONNES_JSON: Record<Table, string[]> = {
  parametres: ['tvaMedicaments', 'modesPaiement', 'exercice'],
  comptes: [],
  categories: [],
  operations: ['repartition'],
  ecritures: ['lignes'],
  immobilisations: [],
};

const TABLES = Object.keys(COLONNES_JSON) as Table[];
/** Feuilles absentes des sauvegardes antérieures : lues comme vides. */
const FEUILLES_FACULTATIVES = new Set<string>(['immobilisations']);

function lireJson(v: unknown, feuille: string, colonne: string): unknown {
  try {
    return JSON.parse(String(v));
  } catch {
    throw new ErreurSaisie(`Sauvegarde corrompue : cellule illisible dans la feuille « ${feuille} », colonne « ${colonne} ».`);
  }
}

function enFeuille(lignes: Ligne[], json: string[]): (string | number | boolean | null)[][] {
  const colonnes = [...new Set(lignes.flatMap((l) => Object.keys(l)))];
  return [
    colonnes,
    ...lignes.map((l) =>
      colonnes.map((c) => {
        const v = l[c];
        if (v === undefined || v === null) return null;
        return json.includes(c) ? JSON.stringify(v) : (v as string | number | boolean);
      }),
    ),
  ];
}

function depuisFeuille(ws: XLSX.WorkSheet, json: string[], nom_feuille: string): Ligne[] {
  const [entetes = [], ...lignes] = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
  return lignes.map((cellules) => {
    const l: Ligne = {};
    entetes.forEach((nom, i) => {
      const v = cellules[i];
      if (v === null || v === undefined) return;
      l[String(nom)] = json.includes(String(nom)) ? lireJson(v, nom_feuille, String(nom)) : v;
    });
    return l;
  });
}

export async function exporterSauvegarde(d: Depot): Promise<ArrayBuffer> {
  const tout = await d.exporterTout();
  const meta = [
    { cle: CLE_FORMAT, valeur: VERSION_FORMAT },
    ...tout.meta.filter((m) => m.cle !== CLE_FORMAT),
  ];
  return versClasseur([
    ...TABLES.map((t) => ({ nom: t, lignes: enFeuille(tout[t] as unknown as Ligne[], COLONNES_JSON[t]) })),
    { nom: 'meta', lignes: enFeuille(meta, ['valeur']) },
  ]);
}

function verifier(d: DonneesImportees): void {
  if (d.parametres.length === 0) throw new ErreurSaisie('Sauvegarde incomplète : aucun paramètre.');
  const ids = new Set<string>();
  for (const o of d.operations as Partial<Operation>[]) {
    if (!o.id || !o.date || !o.type || typeof o.montantTTC !== 'number') {
      throw new ErreurSaisie('Sauvegarde corrompue : une opération n\'a pas d\'identifiant, de date, de type ou de montant.');
    }
    ids.add(o.id);
  }
  for (const e of d.ecritures as Partial<Ecriture>[]) {
    if (!e.id || !e.date || !e.journal || !Array.isArray(e.lignes)) {
      throw new ErreurSaisie('Sauvegarde corrompue : une écriture n\'a pas d\'identifiant, de date, de journal ou de lignes.');
    }
    if (!estEquilibree(e as Ecriture)) {
      throw new ErreurSaisie(`Sauvegarde corrompue : l'écriture ${e.id} est déséquilibrée (débit différent du crédit).`);
    }
    if (e.operationId != null && !ids.has(e.operationId)) {
      throw new ErreurSaisie(`Sauvegarde corrompue : l'écriture ${e.id} renvoie à une opération absente.`);
    }
  }
  for (const i of d.immobilisations as Partial<Immobilisation>[]) {
    if (!i.id || !i.dateAcquisition || typeof i.valeurOrigine !== 'number' || typeof i.dureeAnnees !== 'number') {
      throw new ErreurSaisie('Sauvegarde corrompue : une immobilisation n\'a pas d\'identifiant, de date, de valeur ou de durée.');
    }
  }
}

export async function restaurerSauvegarde(d: Depot, donnees: ArrayBuffer): Promise<void> {
  await d.verifierHorsOfficine();
  if (!(await d.estVide())) {
    throw new ErreurSaisie('Restauration impossible : le dépôt est non vide (des opérations, écritures ou immobilisations existent déjà).');
  }
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(new Uint8Array(donnees), { type: 'array' });
  } catch {
    throw new ErreurSaisie('Fichier de sauvegarde illisible.');
  }
  for (const nom of [...TABLES, 'meta']) {
    if (!wb.Sheets[nom] && !FEUILLES_FACULTATIVES.has(nom)) throw new ErreurSaisie(`Sauvegarde incomplète : la feuille « ${nom} » est absente.`);
  }
  const meta = depuisFeuille(wb.Sheets['meta'], ['valeur'], 'meta') as { cle: string; valeur: unknown }[];
  const version = meta.find((m) => m.cle === CLE_FORMAT)?.valeur;
  if (version !== VERSION_FORMAT) {
    throw new ErreurSaisie(`Version de sauvegarde inconnue : ${String(version ?? 'absente')}.`);
  }
  const lire = (t: Table) => (wb.Sheets[t] ? depuisFeuille(wb.Sheets[t], COLONNES_JSON[t], t) : []);
  const tout = {
    parametres: lire('parametres'),
    comptes: lire('comptes'),
    categories: lire('categories'),
    operations: lire('operations'),
    // Une cellule vide est une écriture sans opération (ouverture) : null, pas absent.
    ecritures: lire('ecritures').map((e) => ({ ...e, operationId: e.operationId ?? null })),
    immobilisations: lire('immobilisations'),
    meta: meta.filter((m) => m.cle !== CLE_FORMAT),
  } as unknown as DonneesImportees;
  verifier(tout);
  await d.importerTout(tout);
}
