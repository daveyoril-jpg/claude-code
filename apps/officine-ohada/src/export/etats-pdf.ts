import type { jsPDF } from 'jspdf';
import type { CellInput, RowInput } from 'jspdf-autotable';
import { formaterMontant } from '../domain/montant';
import { AVERTISSEMENT, verifierControles, type DonneesEtats } from '../etats/assembler';
import { lignesEntete, sectionsEtats, type Cellule } from './etats-tableaux';

const MARGE = 14;
const BAS_TABLEAUX = 18;
/** Ligne de titres et première ligne d'un tableau (7,5 pt, marges de cellule comprises). */
const HAUTEUR_MIN_TABLEAU = 12;

/**
 * Caractères hors WinAnsi (encodage des polices standard du PDF) remplacés par un équivalent : signe moins,
 * flèche, « différent de », espace fine ; tout autre caractère inconnu devient « ? ».
 */
const REMPLACEMENTS: Record<string, string> = { '−': '-', '→': '->', '≠': '<>', ' ': ' ' };
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const versWinAnsi = (s: string) => [...s].map((c) => {
  const code = c.codePointAt(0)!;
  if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(c)) return c;
  return REMPLACEMENTS[c] ?? '?';
}).join('');

/** Montant sans l'unité (précisée en en-tête) ; N-1 inconnu « — ». */
const montant = (m: number | null) => (m === null ? '—' : formaterMontant(m).replace(/ FCFA$/, ''));

function cellule(v: Cellule, gras: boolean): CellInput {
  const styles = gras ? { fontStyle: 'bold' as const } : {};
  if (typeof v === 'string') return { content: versWinAnsi(v), styles };
  return { content: montant(v), styles: { ...styles, halign: 'right' as const } };
}

interface LigneEntete { texte: string; y: number; gras: boolean }

/**
 * En-tête découpé à la largeur imprimable (raison sociale en 11 pt gras, autres lignes en 8 pt) ; `haut` est la
 * marge haute des tableaux, sous le filet qui ferme l'en-tête.
 */
function mettreEnPageEntete(doc: jsPDF, d: DonneesEtats): { lignes: LigneEntete[]; filet: number; haut: number } {
  const largeur = doc.internal.pageSize.getWidth() - 2 * MARGE;
  const [raisonSociale, ...autres] = lignesEntete(d).map(versWinAnsi);
  const lignes: LigneEntete[] = [];
  let y = 12;
  doc.setFont('helvetica', 'bold').setFontSize(11);
  for (const t of doc.splitTextToSize(raisonSociale, largeur) as string[]) {
    lignes.push({ texte: t, y, gras: true });
    y += 4.6;
  }
  y += 0.4;
  doc.setFont('helvetica', 'normal').setFontSize(8);
  for (const t of autres.flatMap((l) => doc.splitTextToSize(l, largeur) as string[])) {
    lignes.push({ texte: t, y, gras: false });
    y += 3.6;
  }
  const filet = y - 1.5;
  return { lignes, filet, haut: filet + 5 };
}

function enteteEtPied(doc: jsPDF, entete: ReturnType<typeof mettreEnPageEntete>): void {
  const largeur = doc.internal.pageSize.getWidth();
  const hauteur = doc.internal.pageSize.getHeight();
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    for (const l of entete.lignes) {
      doc.setFont('helvetica', l.gras ? 'bold' : 'normal').setFontSize(l.gras ? 11 : 8).text(l.texte, MARGE, l.y);
    }
    doc.setLineWidth(0.2).line(MARGE, entete.filet, largeur - MARGE, entete.filet);
    doc.setFont('helvetica', 'normal').setFontSize(7).text(AVERTISSEMENT, MARGE, hauteur - 10);
    doc.text(`Page ${p} / ${pages}`, largeur - MARGE, hauteur - 10, { align: 'right' });
  }
}

/**
 * PDF des états (A4 portrait) : un état par page ou suite de pages, en-tête d'identité et pied de page
 * (avertissement, numéro de page) sur chaque page. Refusé (ErreurSaisie) si un contrôle est en échec.
 */
export async function exporterEtatsPdf(d: DonneesEtats): Promise<Blob> {
  verifierControles(d.controles);
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  // Non compressé : quelques pages de texte, lisibles et vérifiables.
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: false });
  const finTableau = () => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const entete = mettreEnPageEntete(doc, d);
  const { haut } = entete;
  const basDePage = doc.internal.pageSize.getHeight() - BAS_TABLEAUX;

  sectionsEtats(d).forEach((s, i) => {
    if (i > 0) doc.addPage();
    doc.setFont('helvetica', 'bold').setFontSize(12).text(versWinAnsi(s.titre), MARGE, haut + 2);
    let y = haut + 6;
    for (const t of s.tableaux) {
      if (t.sousTitre) {
        // Le sous-titre ne reste pas seul en bas de page : il faut aussi la ligne de titres et une ligne du tableau.
        if (y + 5 + HAUTEUR_MIN_TABLEAU > basDePage) {
          doc.addPage();
          y = haut;
        }
        doc.setFont('helvetica', 'bold').setFontSize(9).text(versWinAnsi(t.sousTitre), MARGE, y + 3);
        y += 5;
      }
      const body: RowInput[] = t.lignes.map((l) => l.cellules.map((c) => cellule(c, !!l.gras)));
      autoTable(doc, {
        startY: y,
        head: [t.colonnes.map(versWinAnsi)],
        body,
        theme: 'grid',
        margin: { left: MARGE, right: MARGE, top: haut, bottom: BAS_TABLEAUX },
        styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 1.2, overflow: 'linebreak' },
        headStyles: { fillColor: [11, 122, 75], textColor: 255, fontStyle: 'bold' },
      });
      y = finTableau() + 6;
    }
  });
  enteteEtPied(doc, entete);
  return doc.output('blob');
}
