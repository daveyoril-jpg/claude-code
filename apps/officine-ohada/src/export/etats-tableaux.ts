import { formaterDate, type Montant } from '../domain/montant';
import type { LigneEtat } from '../etats/bilan';
import type { DonneesEtats } from '../etats/assembler';

/**
 * Mise en tableaux des états, commune aux exports PDF et Excel : les montants restent des nombres (null = N-1
 * inconnu) ; chaque format les présente à sa façon.
 */
export type Cellule = string | Montant | null;

export interface LigneTableau { cellules: Cellule[]; gras?: boolean }

export interface Tableau { sousTitre?: string; colonnes: string[]; lignes: LigneTableau[] }

/** Un état : un titre (PDF), un nom de feuille (Excel) et un ou plusieurs tableaux. */
export interface Section { titre: string; feuille: string; tableaux: Tableau[] }

const COLONNES_ACTIF = ['Réf.', 'Libellé', 'Brut', 'Amort.-Dépréc.', 'Net N', 'Net N-1'];
const COLONNES_ETAT = ['Réf.', 'Libellé', 'N', 'N-1'];

const ligneActif = (l: LigneEtat): LigneTableau =>
  ({ cellules: [l.code, l.libelle, l.brut ?? null, l.amort ?? null, l.net, l.netN1], gras: l.total });
const ligneEtat = (l: LigneEtat): LigneTableau => ({ cellules: [l.code, l.libelle, l.net, l.netN1], gras: l.total });

/** Mention des états d'un exercice non clôturé (en-tête des exports, bandeau de l'écran). */
export const PROVISOIRE = 'États provisoires — exercice non clôturé : stock final et amortissements non comptabilisés';

const libelleSysteme = (s: DonneesEtats['systeme']) => (s === 'normal' ? 'Système normal' : 'Système minimal de trésorerie');

/**
 * Lignes d'en-tête (sans ligne vide) : identité de l'officine, exercice et système, mention « États provisoires »
 * si l'exercice n'est pas clôturé, unité monétaire.
 */
export function lignesEntete(d: DonneesEtats): string[] {
  const { identite: i, exercice: e } = d;
  const lieu = [i.adresse, i.ville].map((x) => x.trim()).filter(Boolean).join(', ');
  const lignes = [
    i.raisonSociale.trim() || 'Raison sociale non renseignée',
    `NIF : ${i.nif.trim() || '—'} — RCCM : ${i.rccm.trim() || '—'}`,
    [lieu, i.exploitant.trim() && `Exploitant : ${i.exploitant.trim()}`].filter(Boolean).join(' — '),
    `Exercice du ${formaterDate(e.debut)} au ${formaterDate(e.fin)} — ${libelleSysteme(d.systeme)}`,
    d.cloture ? '' : PROVISOIRE,
    'Montants en FCFA',
  ];
  return lignes.filter(Boolean);
}

export function sectionsEtats(d: DonneesEtats): Section[] {
  const sections: Section[] = [];
  if (d.bilan) {
    sections.push(
      { titre: 'Bilan — Actif', feuille: 'Bilan actif', tableaux: [{ colonnes: COLONNES_ACTIF, lignes: d.bilan.actif.map(ligneActif) }] },
      { titre: 'Bilan — Passif', feuille: 'Bilan passif', tableaux: [{ colonnes: COLONNES_ETAT, lignes: d.bilan.passif.map(ligneEtat) }] },
    );
  }
  if (d.compteResultat) {
    sections.push({
      titre: 'Compte de résultat', feuille: 'Compte de résultat',
      tableaux: [{ colonnes: COLONNES_ETAT, lignes: d.compteResultat.lignes.map(ligneEtat) }],
    });
  }
  if (d.tft) {
    sections.push({
      titre: 'Tableau des flux de trésorerie', feuille: 'TFT',
      tableaux: [{ colonnes: COLONNES_ETAT, lignes: d.tft.lignes.map(ligneEtat) }],
    });
  }
  if (d.notes) {
    sections.push({
      titre: 'Notes annexes', feuille: 'Notes',
      tableaux: d.notes.map((n) => ({
        sousTitre: `Note ${n.numero} — ${n.titre}`,
        colonnes: n.colonnes,
        // La dernière ligne d'une note est son total.
        lignes: n.lignes.map((cellules, i) => ({ cellules, gras: i === n.lignes.length - 1 })),
      })),
    });
  }
  if (d.smt) {
    const e = d.smt;
    const detail = (ls: typeof e.recettes): LigneTableau[] => ls.map((l) => ({ cellules: [l.libelle, l.montant] }));
    sections.push({
      titre: 'État des recettes et des dépenses', feuille: 'Recettes et dépenses',
      tableaux: [{
        colonnes: ['Libellé', 'Montant'],
        lignes: [
          { cellules: ['Trésorerie en début d’exercice', e.tresorerieDebut], gras: true },
          { cellules: ['Recettes'], gras: true },
          ...detail(e.recettes),
          { cellules: ['Total des recettes', e.totalRecettes], gras: true },
          { cellules: ['Dépenses'], gras: true },
          ...detail(e.depenses),
          { cellules: ['Total des dépenses', e.totalDepenses], gras: true },
          { cellules: ['Excédent (ou insuffisance) des recettes sur les dépenses', e.resultat], gras: true },
          { cellules: ['Trésorerie en fin d’exercice', e.tresorerieFin], gras: true },
        ],
      }],
    });
  }
  sections.push({
    titre: 'Contrôles', feuille: 'Contrôles',
    tableaux: [{
      colonnes: ['Contrôle', 'Résultat', 'Écart'],
      lignes: d.controles.map((c) => ({ cellules: [c.libelle, c.ok ? 'OK' : 'Échec', c.ecart] })),
    }],
  });
  return sections;
}
