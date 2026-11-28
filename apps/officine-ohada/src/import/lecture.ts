import * as XLSX from 'xlsx';

export type Cellule = string | number | null;

export interface Feuille {
  nom: string;
  entetes: string[];
  lignes: Cellule[][];
}

function estBinaire(o: Uint8Array): boolean {
  const zip = o[0] === 0x50 && o[1] === 0x4b;
  const ole = o[0] === 0xd0 && o[1] === 0xcf && o[2] === 0x11 && o[3] === 0xe0;
  return zip || ole;
}

/** Lit un CSV en gardant toutes les cellules en texte (pas de conversion de dates à l'américaine). */
function lireCsv(texte: string): Cellule[][] {
  const premiere = texte.split(/\r?\n/, 1)[0] ?? '';
  const sep = (premiere.match(/;/g)?.length ?? 0) > (premiere.match(/,/g)?.length ?? 0) ? ';' : ',';
  const lignes: Cellule[][] = [];
  let ligne: Cellule[] = [];
  let cellule = '';
  let guillemets = false;
  const finCellule = () => {
    ligne.push(cellule === '' ? null : cellule);
    cellule = '';
  };
  const finLigne = () => {
    finCellule();
    lignes.push(ligne);
    ligne = [];
  };
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (guillemets) {
      if (c === '"' && texte[i + 1] === '"') { cellule += '"'; i++; }
      else if (c === '"') guillemets = false;
      else cellule += c;
    } else if (c === '"') guillemets = true;
    else if (c === sep) finCellule();
    else if (c === '\n') finLigne();
    else if (c !== '\r') cellule += c;
  }
  if (cellule !== '' || ligne.length > 0) finLigne();
  return lignes;
}

function versFeuille(nom: string, brut: Cellule[][]): Feuille {
  const [premiere = [], ...reste] = brut;
  const entetes = premiere.map((c) => (c === null ? '' : String(c).trim()));
  const largeur = entetes.length;
  const lignes = reste.map((l) => {
    const copie = l.slice(0, Math.max(largeur, l.length));
    while (copie.length < largeur) copie.push(null);
    return copie.map((c) => (typeof c === 'string' && c.trim() === '' ? null : c));
  });
  return { nom, entetes, lignes };
}

/** Lit un classeur .xlsx, .xls ou .csv. `lignes[i]` correspond à la ligne Excel i + 2 (l'en-tête est la ligne 1). */
export function lireClasseur(donnees: ArrayBuffer): { feuilles: Feuille[] } {
  const octets = new Uint8Array(donnees);
  if (!estBinaire(octets)) {
    const texte = new TextDecoder('utf-8').decode(octets).replace(/^﻿/, '');
    return { feuilles: [versFeuille('CSV', lireCsv(texte))] };
  }
  const wb = XLSX.read(octets, { type: 'array' });
  return {
    feuilles: wb.SheetNames.map((nom) =>
      versFeuille(
        nom,
        XLSX.utils.sheet_to_json<Cellule[]>(wb.Sheets[nom], { header: 1, raw: true, defval: null, blankrows: true }),
      ),
    ),
  };
}
