/** Montant en francs CFA (XAF), toujours un entier. */
export type Montant = number;

const NBSP = '\u00a0';

export function formaterMontant(m: Montant): string {
  const signe = m < 0 ? '-' : '';
  const chiffres = String(Math.abs(Math.trunc(m))).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${signe}${chiffres}${NBSP}FCFA`;
}

/** Lit un montant entier ; refuse les décimales et le texte non numérique. */
export function lireMontant(texte: string | number): Montant | null {
  if (typeof texte === 'number') return Number.isSafeInteger(texte) ? texte : null;
  let s = texte
    .replace(/FCFA|XAF|F\s*CFA/gi, '')
    .replace(/[\s\u00a0\u202f]/g, '');
  if (!/^-?(\d+|\d{1,3}(\.\d{3})+)$/.test(s)) return null;
  s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

const ANNEE_MIN = 1900;
const ANNEE_MAX = 2100;

function dateValide(a: number, m: number, j: number): string | null {
  if (a < ANNEE_MIN || a > ANNEE_MAX) return null;
  const d = new Date(Date.UTC(a, m - 1, j));
  if (d.getUTCFullYear() !== a || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== j) return null;
  return d.toISOString().slice(0, 10);
}

/** Lit ISO, JJ/MM/AAAA, JJ-MM-AAAA ou numéro de série Excel ; renvoie l'ISO ou null (années 1900 à 2100). */
export function lireDate(v: string | number): string | null {
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || v < 1) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    if (Number.isNaN(d.getTime())) return null;
    const a = d.getUTCFullYear();
    return a < ANNEE_MIN || a > ANNEE_MAX ? null : d.toISOString().slice(0, 10);
  }
  const s = v.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return dateValide(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m) return dateValide(+m[3], +m[2], +m[1]);
  return null;
}

export function formaterDate(iso: string): string {
  const [a, m, j] = iso.split('-');
  return `${j}/${m}/${a}`;
}
