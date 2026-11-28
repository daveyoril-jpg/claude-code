import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import { Depot } from '../data/depot';
import { balance } from '../domain/balance';
import { devinerCorrespondance } from '../import/correspondance';
import { lireClasseur } from '../import/lecture';
import { parametresParDefaut } from '../domain/parametres';
import { exporterComptabilite, modeleSaisie } from './excel';
import { exporterSauvegarde, restaurerSauvegarde } from './sauvegarde';

let d: Depot;

beforeAll(async () => {
  d = await Depot.ouvrir('export-' + crypto.randomUUID());
  await d.enregistrerOuverture(
    [
      { compte: '521', montant: 500000, sens: 'debit' },
      { compte: '101', montant: 500000, sens: 'credit' },
    ],
    '2026-01-01',
  );
  await d.ajouterOperation({
    date: '2026-01-05', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes du jour',
    montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 120000 }, { modeId: 'airtel', montant: 80000 }], source: 'saisie',
  });
  await d.ajouterOperation({
    date: '2026-01-06', type: 'achat', categorieId: 'achat_medicaments', libelle: 'Achat grossiste',
    montantTTC: 90000, repartition: [], tiers: 'Grossiste Libreville', source: 'saisie',
  });
  await d.ajouterOperation({
    date: '2026-01-07', type: 'depense', categorieId: 'depense_loyer', libelle: 'Loyer janvier',
    montantTTC: 60000, repartition: [{ modeId: 'especes', montant: 60000 }], source: 'import', empreinteImport: 'abc123',
  });
  await d.cloturerPeriode('2026-01-31');
});

describe('exports Excel', () => {
  it('le modèle de saisie est reconnu par devinerCorrespondance', () => {
    const m = lireClasseur(modeleSaisie());
    expect(m.feuilles.map((f) => f.nom)).toEqual(['Achats', 'Ventes du jour', 'Dépenses', 'Catégories']);
    expect(devinerCorrespondance(m.feuilles[1].entetes)).toMatchObject({
      date: 0, montant: expect.any(Number), 'mode:especes': expect.any(Number), 'mode:airtel': expect.any(Number), 'mode:banque': expect.any(Number),
    });
    expect(devinerCorrespondance(m.feuilles[0].entetes)).toMatchObject({ categorie: 1, libelle: 2, fournisseur: 7 });
    const moov = [...parametresParDefaut(2026).modesPaiement, { id: 'moov_money', libelle: 'Moov Money', compte: '5522' }];
    expect(lireClasseur(modeleSaisie(undefined, moov)).feuilles[1].entetes).toContain('Moov Money');
    expect(m.feuilles[3].lignes.length).toBeGreaterThan(0);
  });

  it('exporte journal, grand livre et balance', async () => {
    const ecritures = await d.ecritures();
    const compta = lireClasseur(exporterComptabilite(ecritures, await d.comptes()));
    expect(compta.feuilles.map((f) => f.nom)).toEqual(['Journal', 'Grand livre', 'Balance']);
    expect(compta.feuilles[0].entetes).toEqual(['Date', 'Journal', 'N° écriture', 'Compte', 'Libellé', 'Débit', 'Crédit']);
    expect(compta.feuilles[0].lignes.length).toBe(ecritures.reduce((n, e) => n + e.lignes.length, 0));
    expect(compta.feuilles[0].lignes[0][0]).toBe('01/01/2026');
    const gl = compta.feuilles[1].lignes;
    expect(gl.filter((l) => l[1] !== null).every((l) => /^\d{2}\/\d{2}\/\d{4}$/.test(String(l[0])))).toBe(true);
    const bal = compta.feuilles[2].lignes;
    const total = bal[bal.length - 1];
    expect(total[0]).toBe('Total');
    expect(total[2]).toBe(total[3]);
  });
});

describe('sauvegarde', () => {
  it('aller-retour identique, ouverture et clôture comprises', async () => {
    const sauv = await exporterSauvegarde(d);
    const vide = await Depot.ouvrir('vide-' + crypto.randomUUID());
    await restaurerSauvegarde(vide, sauv);
    expect(await vide.operations()).toEqual(await d.operations());
    expect(await vide.parametres()).toEqual(await d.parametres());
    expect(await vide.categories()).toEqual(await d.categories());
    const tri = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => a.id.localeCompare(b.id));
    expect(tri(await vide.ecritures())).toEqual(tri(await d.ecritures()));
    expect((await vide.ecritures()).some((e) => e.journal === 'AN')).toBe(true);
    expect(await vide.dateCloture()).toBe('2026-01-31');
    expect(await vide.empreintesImport()).toEqual(await d.empreintesImport());
    expect(balance(await vide.ecritures(), await vide.comptes())).toEqual(balance(await d.ecritures(), await d.comptes()));
    await expect(restaurerSauvegarde(d, sauv)).rejects.toThrow(/non vide/);
  });

  it('refuse une version de format inconnue', async () => {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(new Uint8Array(await exporterSauvegarde(d)), { type: 'array' });
    wb.Sheets['meta']['B2'] = { t: 'n', v: 99 };
    const faux = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const vide = await Depot.ouvrir('vide-' + crypto.randomUUID());
    await expect(restaurerSauvegarde(vide, faux)).rejects.toThrow(/Version de sauvegarde inconnue/);
  });

  async function modifie(f: (XLSX: typeof import('xlsx'), wb: import('xlsx').WorkBook) => void) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(new Uint8Array(await exporterSauvegarde(d)), { type: 'array' });
    f(XLSX, wb);
    return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  }

  it('refuse une sauvegarde incomplète sans toucher au dépôt', async () => {
    const faux = await modifie((X, wb) => {
      delete wb.Sheets['comptes'];
      wb.SheetNames = wb.SheetNames.filter((n) => n !== 'comptes');
    });
    const vide = await Depot.ouvrir('vide-' + crypto.randomUUID());
    const avant = await vide.exporterTout();
    await expect(restaurerSauvegarde(vide, faux)).rejects.toThrow(/« comptes » est absente/);
    expect(await vide.exporterTout()).toEqual(avant);
  });

  it('refuse un JSON corrompu', async () => {
    const faux = await modifie((X, wb) => {
      const ws = wb.Sheets['ecritures'];
      const col = (X.utils.sheet_to_json<string[]>(ws, { header: 1 })[0]).indexOf('lignes');
      ws[X.utils.encode_cell({ r: 1, c: col })] = { t: 's', v: '{pas du json' };
    });
    const vide = await Depot.ouvrir('vide-' + crypto.randomUUID());
    await expect(restaurerSauvegarde(vide, faux)).rejects.toThrow(/cellule illisible/);
  });

  it('refuse une écriture déséquilibrée', async () => {
    const faux = await modifie((X, wb) => {
      const ws = wb.Sheets['ecritures'];
      const col = (X.utils.sheet_to_json<string[]>(ws, { header: 1 })[0]).indexOf('lignes');
      ws[X.utils.encode_cell({ r: 1, c: col })] = { t: 's', v: JSON.stringify([{ compte: '521', debit: 100, credit: 0 }]) };
    });
    const vide = await Depot.ouvrir('vide-' + crypto.randomUUID());
    await expect(restaurerSauvegarde(vide, faux)).rejects.toThrow(/déséquilibrée/);
    expect(await vide.estVide()).toBe(true);
  });
});
