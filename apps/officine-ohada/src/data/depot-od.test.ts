import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Depot } from './depot';
import { ErreurSaisie } from '../domain/ecritures';
import { balance } from '../domain/balance';

const nouveau = () => 'od-' + crypto.randomUUID();
const valide = {
  date: '2026-05-10',
  libelle: 'Loyer régularisé',
  lignes: [
    { compte: '6222', debit: 50_000, credit: 0 },
    { compte: '571', debit: 0, credit: 50_000 },
  ],
};

async function depotPropre(): Promise<Depot> {
  const d = await Depot.ouvrir(nouveau());
  await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
  return d;
}

describe('Depot — écritures manuelles (OD)', () => {
  it('accepte 6222 D / 571 C, la met en file et la montre dans la balance', async () => {
    const d = await depotPropre();
    const e = await d.ajouterEcritureManuelle(valide);
    expect(e).toMatchObject({ journal: 'OD', operationId: null, date: '2026-05-10', libelle: 'Loyer régularisé' });
    const [stockee] = await d.ecritures();
    expect(stockee.id).toBe(e.id);
    expect(await d.fileSync()).toEqual([{ n: expect.any(Number), table: 'ecritures', cle: e.id, maj: stockee.maj }]);
    const bal = balance(await d.ecritures(), await d.comptes());
    expect(bal.lignes.find((l) => l.compte === '6222')).toMatchObject({ debit: 50_000, credit: 0 });
    expect(bal.lignes.find((l) => l.compte === '571')).toMatchObject({ debit: 0, credit: 50_000 });
  });

  it.each([
    ['déséquilibrée', { ...valide, lignes: [valide.lignes[0], { compte: '571', debit: 0, credit: 40_000 }] }],
    ['moins de 2 lignes', { ...valide, lignes: [{ compte: '6222', debit: 0, credit: 0 }] }],
    ['compte inconnu', { ...valide, lignes: [valide.lignes[0], { compte: '999999', debit: 0, credit: 50_000 }] }],
    ['montant non entier', { ...valide, lignes: [{ compte: '6222', debit: 10.5, credit: 0 }, { compte: '571', debit: 0, credit: 10.5 }] }],
    ['montant négatif', { ...valide, lignes: [{ compte: '6222', debit: -5, credit: 0 }, { compte: '571', debit: 0, credit: -5 }] }],
    ['ligne à la fois débit et crédit', { ...valide, lignes: [{ compte: '6222', debit: 5, credit: 5 }, { compte: '571', debit: 0, credit: 0 }] }],
    ['libellé vide', { ...valide, libelle: '   ' }],
    ['date invalide', { ...valide, date: '10/05/2026' }],
  ])('refuse une écriture %s sans rien écrire', async (_nom, e) => {
    const d = await depotPropre();
    await expect(d.ajouterEcritureManuelle(e)).rejects.toBeInstanceOf(ErreurSaisie);
    expect(await d.ecritures()).toHaveLength(0);
    expect(await d.fileSync()).toHaveLength(0);
  });

  it('refuse une période clôturée', async () => {
    const d = await depotPropre();
    await d.cloturerPeriode('2026-06-30');
    await expect(d.ajouterEcritureManuelle(valide)).rejects.toThrow(/clôturée/);
    expect(await d.ecritures()).toHaveLength(0);
  });

  it('supprime une écriture manuelle et met la suppression en file', async () => {
    const d = await depotPropre();
    const e = await d.ajouterEcritureManuelle(valide);
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.supprimerEcritureManuelle(e.id);
    expect(await d.ecritures()).toHaveLength(0);
    expect((await d.fileSync()).map((f) => [f.table, f.cle])).toEqual([['ecritures', e.id]]);
  });

  it('refuse de supprimer une écriture liée à une opération', async () => {
    const d = await depotPropre();
    await d.ajouterOperation({
      date: '2026-03-10', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
      montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }], source: 'saisie',
    });
    const [liee] = await d.ecritures();
    await expect(d.supprimerEcritureManuelle(liee.id)).rejects.toBeInstanceOf(ErreurSaisie);
    expect(await d.ecritures()).toHaveLength(1);
  });

  it("refuse de supprimer l'ouverture, une écriture d'acquisition ou en période clôturée", async () => {
    const d = await depotPropre();
    await d.enregistrerOuverture([{ compte: '571', montant: 1000, sens: 'debit' }, { compte: '101', montant: 1000, sens: 'credit' }], '2026-01-01');
    await expect(d.supprimerEcritureManuelle('ouverture')).rejects.toBeInstanceOf(ErreurSaisie);
    await d.enregistrerParametres({ ...(await d.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
    await d.enregistrerImmobilisation({
      id: 'immo-x', libelle: 'Frigo', compte: '2441', compteAmortissement: '2844',
      dateAcquisition: '2026-02-01', valeurOrigine: 100_000, dureeAnnees: 5,
    }, { aCredit: true });
    await expect(d.supprimerEcritureManuelle('acq-immo-x')).rejects.toBeInstanceOf(ErreurSaisie);
    const e = await d.ajouterEcritureManuelle(valide);
    await d.cloturerPeriode('2026-06-30');
    await expect(d.supprimerEcritureManuelle(e.id)).rejects.toThrow(/clôturée/);
    expect((await d.ecritures()).some((x) => x.id === e.id)).toBe(true);
  });

  it('refuse de supprimer une écriture inconnue', async () => {
    const d = await depotPropre();
    await expect(d.supprimerEcritureManuelle('nope')).rejects.toBeInstanceOf(ErreurSaisie);
  });
});
