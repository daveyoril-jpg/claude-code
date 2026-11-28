import * as XLSX from 'xlsx';
import { balance, grandLivre, journal } from '../domain/balance';
import { categoriesParDefaut } from '../domain/categories';
import { formaterDate } from '../domain/montant';
import { parametresParDefaut } from '../domain/parametres';
import type { Categorie, Compte, Ecriture, ModePaiement } from '../domain/types';

type Cellule = string | number | boolean | null;

export function versClasseur(feuilles: { nom: string; lignes: Cellule[][] }[]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const f of feuilles) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(f.lignes), f.nom);
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

/** Classeur vierge à remplir puis importer ; les en-têtes sont reconnus par devinerCorrespondance. */
export function modeleSaisie(
  categories: Categorie[] = categoriesParDefaut(),
  modes: ModePaiement[] = parametresParDefaut(2000).modesPaiement,
): ArrayBuffer {
  const base = ['Date', 'Catégorie', 'Libellé', 'Montant total', ...modes.map((m) => m.libelle)];
  const liste = (types: Categorie['type'][]) => categories.filter((c) => types.includes(c.type));
  return versClasseur([
    { nom: 'Achats', lignes: [[...base, 'Fournisseur']] },
    { nom: 'Ventes du jour', lignes: [base] },
    { nom: 'Dépenses', lignes: [base] },
    {
      nom: 'Catégories',
      lignes: [
        ['Catégorie', 'Libellé', 'Type'],
        ...liste(['achat', 'vente_jour', 'depense']).map((c): Cellule[] => [c.id, c.libelle, c.type]),
      ],
    },
  ]);
}

export function exporterComptabilite(
  ecritures: Ecriture[],
  comptes: Compte[],
  periode?: { du: string; au: string },
): ArrayBuffer {
  const libelleCompte = (n: string) => comptes.find((c) => c.numero === n)?.libelle ?? 'Compte non répertorié';

  const lignesJournal: Cellule[][] = [['Date', 'Journal', 'N° écriture', 'Compte', 'Libellé', 'Débit', 'Crédit']];
  journal(ecritures, undefined, periode).forEach((e, i) => {
    for (const l of e.lignes) lignesJournal.push([formaterDate(e.date), e.journal, i + 1, l.compte, e.libelle, l.debit, l.credit]);
  });

  const lignesGL: Cellule[][] = [['Date', 'Journal', 'Libellé', 'Débit', 'Crédit', 'Solde']];
  const numeros = [...new Set(ecritures.flatMap((e) => e.lignes.map((l) => l.compte)))].sort();
  for (const n of numeros) {
    const mouvements = grandLivre(ecritures, n, periode);
    if (mouvements.length === 0) continue;
    lignesGL.push([`${n} - ${libelleCompte(n)}`, null, null, null, null, null]);
    for (const m of mouvements) lignesGL.push([formaterDate(m.date), m.journal, m.libelle, m.debit, m.credit, m.solde]);
  }

  const b = balance(ecritures, comptes, periode);
  const lignesBalance: Cellule[][] = [
    ['Compte', 'Libellé', 'Débit', 'Crédit', 'Solde débiteur', 'Solde créditeur'],
    ...b.lignes.map((l): Cellule[] => [l.compte, l.libelle, l.debit, l.credit, l.soldeDebiteur, l.soldeCrediteur]),
    ['Total', null, b.totaux.debit, b.totaux.credit, b.totaux.soldeDebiteur, b.totaux.soldeCrediteur],
  ];

  return versClasseur([
    { nom: 'Journal', lignes: lignesJournal },
    { nom: 'Grand livre', lignes: lignesGL },
    { nom: 'Balance', lignes: lignesBalance },
  ]);
}
