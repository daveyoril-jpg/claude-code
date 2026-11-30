import type { jsPDF } from 'jspdf';
import type { CellInput, RowInput } from 'jspdf-autotable';
import { formaterMontant } from '../domain/montant';
import { AVERTISSEMENT, verifierControles, type DonneesEtats } from '../etats/assembler';
import { lignesEntete, sectionsEtats, type Cellule } from './etats-tableaux';

const MARGE = 14;
const HAUT_TABLEAUX = 34;
const BAS_TABLEAUX = 18;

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

function enteteEtPied(doc: jsPDF, d: DonneesEtats): void {
  const largeur = doc.internal.pageSize.getWidth();
  const hauteur = doc.internal.pageSize.getHeight();
  const [raisonSociale, ...autres] = lignesEntete(d).map(versWinAnsi);
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'bold').setFontSize(11).text(raisonSociale, MARGE, 12);
    doc.setFont('helvetica', 'normal').setFontSize(8);
    autres.forEach((l, i) => doc.text(l, MARGE, 17 + i * 3.6));
    doc.setLineWidth(0.2).line(MARGE, 17 + autres.length * 3.6 - 1.5, largeur - MARGE, 17 + autres.length * 3.6 - 1.5);
    doc.setFontSize(7).text(AVERTISSEMENT, MARGE, hauteur - 10);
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

  sectionsEtats(d).forEach((s, i) => {
    if (i > 0) doc.addPage();
    doc.setFont('helvetica', 'bold').setFontSize(12).text(versWinAnsi(s.titre), MARGE, HAUT_TABLEAUX + 2);
    let y = HAUT_TABLEAUX + 6;
    for (const t of s.tableaux) {
      if (t.sousTitre) {
        doc.setFont('helvetica', 'bold').setFontSize(9).text(versWinAnsi(t.sousTitre), MARGE, y + 3);
        y += 5;
      }
      const body: RowInput[] = t.lignes.map((l) => l.cellules.map((c) => cellule(c, !!l.gras)));
      autoTable(doc, {
        startY: y,
        head: [t.colonnes.map(versWinAnsi)],
        body,
        theme: 'grid',
        margin: { left: MARGE, right: MARGE, top: HAUT_TABLEAUX, bottom: BAS_TABLEAUX },
        styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 1.2, overflow: 'linebreak' },
        headStyles: { fillColor: [11, 122, 75], textColor: 255, fontStyle: 'bold' },
      });
      y = finTableau() + 6;
    }
  });
  enteteEtPied(doc, d);
  return doc.output('blob');
}
