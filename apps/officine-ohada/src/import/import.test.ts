import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { categoriesParDefaut } from '../domain/categories';
import { parametresParDefaut } from '../domain/parametres';
import { convertirLignes, devinerCorrespondance, migrerCorrespondance } from './correspondance';
import { lireClasseur } from './lecture';

function classeur(rows: unknown[][]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Feuille1');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

const ref = { categories: categoriesParDefaut(), parametres: parametresParDefaut(2026) };

describe('import Excel', () => {
  const wb = classeur([
    ['Date', 'Désignation', 'Catégorie', 'Montant', 'Espèces', 'Airtel'],
    [46086, 'Ventes du jour', 'Ventes médicaments', '1 250 000', '1 000 000', '250 000'],
    ['06/03/2026', 'Achat grossiste', 'Achats médicaments', '1.250.000 FCFA', null, null],
    ['31/02/2026', 'Ligne fausse', 'Ventes médicaments', '1000', 1000, null],
    ['07/03/2026', 'Montant illisible', 'Ventes médicaments', 'abc', null, null],
    [null, '', null, null, null, null],
  ]);
  const f = lireClasseur(wb).feuilles[0];
  const corr = devinerCorrespondance(f.entetes);

  it('lit, devine les colonnes, convertit, signale erreurs et doublons', () => {
    expect(corr).toMatchObject({ date: 0, libelle: 1, categorie: 2, montant: 3, 'mode:especes': 4, 'mode:airtel': 5 });
    const r = convertirLignes(f.lignes, corr, { ...ref, dejaImportees: new Set() });
    expect(r.valides).toHaveLength(2);
    expect(r.lignesValides).toEqual([2, 3]);
    expect(r.valides[0]).toMatchObject({ date: '2026-03-05', type: 'vente_jour', montantTTC: 1250000, source: 'import' });
    expect(r.valides[1]).toMatchObject({ type: 'achat', repartition: [{ modeId: 'especes', montant: 1250000 }] });
    expect(r.erreurs.map((e) => e.ligne)).toEqual([4, 5]);
    expect(r.erreurs[1].message).toContain('Montant illisible');

    const r2 = convertirLignes(f.lignes, corr, { ...ref, dejaImportees: new Set(r.valides.map((v) => v.empreinteImport!)) });
    expect(r2.valides).toHaveLength(0);
    expect(r2.doublons).toEqual([2, 3]);
  });

  it('refuse une catégorie inconnue, achat à crédit avec fournisseur, libellé par défaut', () => {
    const lignes = [
      ['05/03/2026', 'Truc', 'Inconnue', 1000, null, 'X'],
      ['05/03/2026', null, 'Achat de médicaments', 5000, null, 'Laborex'],
    ];
    const c = { date: 0, libelle: 1, categorie: 2, montant: 3, 'mode:especes': 4, fournisseur: 5 };
    const r = convertirLignes(lignes, c, { ...ref, dejaImportees: new Set() });
    expect(r.erreurs).toEqual([{ ligne: 2, message: 'Catégorie inconnue : Inconnue' }]);
    expect(r.valides[0]).toMatchObject({ libelle: 'Achat de médicaments', repartition: [], tiers: 'Laborex' });
  });

  it('sans colonne catégorie, la colonne type choisit la catégorie', () => {
    const r = convertirLignes([['05/03/2026', 'Vente', 2000]], { date: 0, type: 1, montant: 2 }, { ...ref, dejaImportees: new Set() });
    expect(r.valides[0]).toMatchObject({ type: 'vente_jour', categorieId: 'vente_medicaments' });
  });

  it('lit un CSV avec point-virgule sans convertir les dates', () => {
    const csv = lireClasseur(new TextEncoder().encode('Date;Montant\n05/03/2026;1000').buffer as ArrayBuffer).feuilles[0];
    expect(csv.lignes).toHaveLength(1);
    expect(csv.lignes[0]).toEqual(['05/03/2026', '1000']);
  });

  it('garde deux lignes identiques du même fichier, et les détecte au réimport', () => {
    const lg = [1, 2].map(() => ['05/03/2026', 'Vente', 'Vente de médicaments', 2000]);
    const corr2 = { date: 0, libelle: 1, categorie: 2, montant: 3 };
    const r = convertirLignes(lg, corr2, { ...ref, dejaImportees: new Set() });
    expect(r.valides).toHaveLength(2);
    expect(r.doublons).toHaveLength(0);
    expect(r.valides[0].empreinteImport).not.toBe(r.valides[1].empreinteImport);
    const r2 = convertirLignes(lg, corr2, { ...ref, dejaImportees: new Set(r.valides.map((v) => v.empreinteImport!)) });
    expect(r2.valides).toHaveLength(0);
    expect(r2.doublons).toEqual([2, 3]);
  });

  it('une colonne « Total espèces » est un paiement, pas le montant', () => {
    expect(devinerCorrespondance(['Date', 'Total', 'Total espèces', 'Airtel'])).toMatchObject({ montant: 1, 'mode:especes': 2, 'mode:airtel': 3 });
  });

  it('les modes par défaut reconnaissent Espèces, Airtel, Airtel Money et Banque', () => {
    expect(devinerCorrespondance(['Espèces', 'Airtel Money', 'Banque'])).toEqual({ 'mode:especes': 0, 'mode:airtel': 1, 'mode:banque': 2 });
    expect(devinerCorrespondance(['Montant', 'Airtel'])).toEqual({ montant: 0, 'mode:airtel': 1 });
  });

  it('une colonne pour un mode de paiement ajouté (Moov Money) est importée', () => {
    const parametres = parametresParDefaut(2026);
    parametres.modesPaiement.push({ id: 'moov_money', libelle: 'Moov Money', compte: '5522' });
    const entetes = ['Date', 'Catégorie', 'Montant', 'Espèces', 'Moov Money'];
    const c = devinerCorrespondance(entetes, parametres.modesPaiement);
    expect(c).toEqual({ date: 0, categorie: 1, montant: 2, 'mode:especes': 3, 'mode:moov_money': 4 });
    const r = convertirLignes(
      [['05/03/2026', 'Vente de médicaments', 30000, 10000, 20000], ['06/03/2026', 'Vente de médicaments', 5000, null, 5000]],
      c,
      { categories: ref.categories, parametres, dejaImportees: new Set() },
    );
    expect(r.erreurs).toEqual([]);
    expect(r.valides[0].repartition).toEqual([{ modeId: 'especes', montant: 10000 }, { modeId: 'moov_money', montant: 20000 }]);
    expect(r.valides[1].repartition).toEqual([{ modeId: 'moov_money', montant: 5000 }]);
  });

  it('sans colonne de paiement, le montant va au mode espèces, sinon au premier mode', () => {
    const parametres = { ...parametresParDefaut(2026), modesPaiement: [{ id: 'caisse', libelle: 'Caisse', compte: '571' }] };
    const r = convertirLignes([['05/03/2026', 'Vente de médicaments', 3000]], { date: 0, categorie: 1, montant: 2 },
      { categories: ref.categories, parametres, dejaImportees: new Set() });
    expect(r.valides[0].repartition).toEqual([{ modeId: 'caisse', montant: 3000 }]);
  });

  it('reprend une correspondance mémorisée avec les anciennes clés', () => {
    const modes = parametresParDefaut(2026).modesPaiement;
    expect(migrerCorrespondance({ date: 0, especes: 1, airtel: 2, banque: 3 }, modes))
      .toEqual({ date: 0, 'mode:especes': 1, 'mode:airtel': 2, 'mode:banque': 3 });
    // Un mode supprimé depuis n'est plus proposé : sa colonne est oubliée.
    expect(migrerCorrespondance({ date: 0, 'mode:moov': 4, 'mode:banque': 5 }, modes)).toEqual({ date: 0, 'mode:banque': 5 });
  });
});
