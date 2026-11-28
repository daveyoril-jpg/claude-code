import * as XLSX from 'xlsx';
import type { Depot, DonneesDepot } from '../data/depot';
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
};

const TABLES = Object.keys(COLONNES_JSON) as Table[];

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

function depuisFeuille(ws: XLSX.WorkSheet | undefined, json: string[]): Ligne[] {
  if (!ws) return [];
  const [entetes = [], ...lignes] = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
  return lignes.map((cellules) => {
    const l: Ligne = {};
    entetes.forEach((nom, i) => {
      const v = cellules[i];
      if (v === null || v === undefined) return;
      l[String(nom)] = json.includes(String(nom)) ? JSON.parse(String(v)) : v;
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

export async function restaurerSauvegarde(d: Depot, donnees: ArrayBuffer): Promise<void> {
  if (!(await d.estVide())) {
    throw new Error('Restauration impossible : le dépôt est non vide (des opérations ou écritures existent déjà).');
  }
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(new Uint8Array(donnees), { type: 'array' });
  } catch {
    throw new Error('Fichier de sauvegarde illisible.');
  }
  const meta = depuisFeuille(wb.Sheets['meta'], ['valeur']) as { cle: string; valeur: unknown }[];
  const version = meta.find((m) => m.cle === CLE_FORMAT)?.valeur;
  if (version !== VERSION_FORMAT) {
    throw new Error(`Version de sauvegarde inconnue : ${String(version ?? 'absente')}.`);
  }
  const lire = (t: Table) => depuisFeuille(wb.Sheets[t], COLONNES_JSON[t]);
  await d.importerTout({
    parametres: lire('parametres'),
    comptes: lire('comptes'),
    categories: lire('categories'),
    operations: lire('operations'),
    // Une cellule vide est une écriture sans opération (ouverture) : null, pas absent.
    ecritures: lire('ecritures').map((e) => ({ ...e, operationId: e.operationId ?? null })),
    meta: meta.filter((m) => m.cle !== CLE_FORMAT),
  } as unknown as DonneesDepot);
}
