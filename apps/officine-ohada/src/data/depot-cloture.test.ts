import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { Depot } from './depot';
import { ErreurSaisie, estEquilibree } from '../domain/ecritures';
import type { Immobilisation } from '../domain/types';

const nouveau = () => 'cloture-' + crypto.randomUUID();

const frigo: Immobilisation = {
  id: 'immo-frigo', libelle: 'Réfrigérateur à vaccins', compte: '2441', compteAmortissement: '2844',
  dateAcquisition: '2026-07-01', valeurOrigine: 1_200_000, dureeAnnees: 5,
};

/** Exercice 2026 complet : ouverture (stock 2 000 000), une vente, un achat, le frigo à crédit ; file vidée. */
async function exercice2026(options: { forme?: 'societe' } = {}): Promise<Depot> {
  const d = await Depot.ouvrir(nouveau());
  await d.enregistrerParametres({
    ...(await d.parametres()),
    ...(options.forme ? { forme: options.forme } : {}),
    exercice: { debut: '2026-01-01', fin: '2026-12-31' },
  });
  await d.enregistrerOuverture([
    { compte: '31', montant: 2_000_000, sens: 'debit' },
    { compte: '571', montant: 500_000, sens: 'debit' },
    { compte: '104', montant: 2_500_000, sens: 'credit' },
  ], '2026-01-01');
  await d.ajouterOperation({
    date: '2026-03-10', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes de mars',
    montantTTC: 1_000_000, repartition: [{ modeId: 'especes', montant: 1_000_000 }], source: 'saisie',
  });
  await d.ajouterOperation({
    date: '2026-04-01', type: 'achat', categorieId: 'achat_medicaments', libelle: 'Grossiste',
    montantTTC: 600_000, repartition: [{ modeId: 'especes', montant: 600_000 }], source: 'saisie',
  });
  await d.enregistrerImmobilisation(frigo, { aCredit: true });
  await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
  return d;
}

const solde = (lignes: { compte: string; debit: number; credit: number }[], compte: string) =>
  lignes.filter((l) => l.compte === compte).reduce((s, l) => s + l.debit - l.credit, 0);

describe('Depot.cloturerExercice', () => {
  it('clôture 2026 : variation de stock, dotation, verrou, à-nouveaux 2027, exercice suivant', async () => {
    const d = await exercice2026();
    const { resultat } = await d.cloturerExercice(2_300_000);
    expect(resultat).toBe(400_000 + 300_000 - 120_986);

    const ecritures = await d.ecritures();
    const parId = new Map(ecritures.map((e) => [e.id, e]));
    const cloture = ['cl-2026-stock-si', 'cl-2026-stock-sf', 'cl-2026-dot-immo-frigo'].map((id) => parId.get(id)!);
    for (const e of cloture) expect(e).toMatchObject({ journal: 'OD', date: '2026-12-31', operationId: null });
    expect(solde(cloture.flatMap((e) => e.lignes), '6031')).toBe(-300_000);
    expect(solde(parId.get('cl-2026-dot-immo-frigo')!.lignes, '681')).toBe(120_986);

    const an = parId.get('an-2027')!;
    expect(an).toMatchObject({ journal: 'AN', date: '2027-01-01', operationId: null });
    expect(estEquilibree(an)).toBe(true);
    expect(solde(an.lignes, '31')).toBe(2_300_000);
    expect(solde(an.lignes, '571')).toBe(900_000);
    expect(solde(an.lignes, '2844')).toBe(-120_986);
    expect(an.lignes.at(-1)).toEqual({ compte: '104', debit: 0, credit: 579_014 });
    expect(an.lignes.some((l) => /^[6-8]/.test(l.compte))).toBe(false);

    const p = await d.parametres();
    expect(p.exercice).toEqual({ debut: '2027-01-01', fin: '2027-12-31' });
    expect(p.exercicesClotures).toEqual(['2026']);
    expect(await d.dateCloture()).toBe('2026-12-31');
  });

  it('tout est mis en file de synchronisation', async () => {
    const d = await exercice2026();
    await d.cloturerExercice(2_300_000);
    const file = (await d.fileSync()).map((f) => `${f.table}:${f.cle}`);
    expect(file).toEqual([
      'ecritures:cl-2026-stock-si', 'ecritures:cl-2026-stock-sf', 'ecritures:cl-2026-dot-immo-frigo',
      'meta:dateCloture', 'ecritures:an-2027', 'parametres:courant',
    ]);
    const majs = (await d.fileSync()).map((f) => f.maj);
    expect([...majs].sort()).toEqual(majs);
  });

  it('une opération datée du 15/12/2026 est ensuite refusée', async () => {
    const d = await exercice2026();
    await d.cloturerExercice(2_300_000);
    await expect(d.ajouterOperation({
      date: '2026-12-15', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Tardive',
      montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
    })).rejects.toThrow(/période clôturée/);
  });

  it('seconde clôture de 2026 refusée', async () => {
    const d = await exercice2026();
    await d.cloturerExercice(2_300_000);
    // Paramètres remis sur 2026 (ex. version d'un autre appareil) : la liste des exercices clôturés fait foi.
    await d.enregistrerParametres({ ...(await d.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow("L'exercice 2026 est déjà clôturé.");
  });

  it('stock final null refusé, sans rien écrire', async () => {
    const d = await exercice2026();
    const avant = await d.ecritures();
    await expect(d.cloturerExercice(null)).rejects.toThrow('Saisissez la valeur du stock au 31/12 (0 si aucun stock).');
    expect(await d.ecritures()).toEqual(avant);
    expect(await d.fileSync()).toEqual([]);
    expect(await d.dateCloture()).toBeNull();
  });

  it('stock final 0 accepté : pas de constatation de stock final, le 31 est soldé', async () => {
    const d = await exercice2026();
    const { resultat } = await d.cloturerExercice(0);
    expect(resultat).toBe(400_000 - 2_000_000 - 120_986);
    const ecritures = await d.ecritures();
    expect(ecritures.some((e) => e.id === 'cl-2026-stock-sf')).toBe(false);
    const an = ecritures.find((e) => e.id === 'an-2027')!;
    expect(estEquilibree(an)).toBe(true);
    expect(an.lignes.some((l) => l.compte === '31')).toBe(false);
    expect(an.lignes.at(-1)).toEqual({ compte: '104', debit: 1_720_986, credit: 0 });
  });

  it('société : résultat au 13 par défaut ; compte de résultat au choix', async () => {
    const d = await exercice2026({ forme: 'societe' });
    await d.cloturerExercice(2_300_000);
    const an = (await d.ecritures()).find((e) => e.id === 'an-2027')!;
    expect(an.lignes.at(-1)).toEqual({ compte: '13', debit: 0, credit: 579_014 });

    const e = await exercice2026();
    await e.cloturerExercice(2_300_000, { compteResultat: '12' });
    expect((await e.ecritures()).find((x) => x.id === 'an-2027')!.lignes.at(-1)).toEqual({ compte: '12', debit: 0, credit: 579_014 });
  });

  it('refuse un compte de résultat inconnu ou hors classe 1', async () => {
    const d = await exercice2026();
    await expect(d.cloturerExercice(0, { compteResultat: '199999' })).rejects.toBeInstanceOf(ErreurSaisie);
    await expect(d.cloturerExercice(0, { compteResultat: '571' })).rejects.toBeInstanceOf(ErreurSaisie);
    expect(await d.dateCloture()).toBeNull();
  });

  it('crée le compte 28x manquant, mis en file', async () => {
    const d = await exercice2026();
    await d.enregistrerImmobilisation({ ...frigo, id: 'immo-v', compte: '2451', compteAmortissement: '28451' }, { aCredit: true });
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.cloturerExercice(2_300_000);
    const compte = (await d.comptes()).find((c) => c.numero === '28451');
    expect(compte).toMatchObject({ numero: '28451', classe: 2 });
    expect(compte!.libelle).toMatch(/^Amortissements — /);
    expect((await d.fileSync()).map((f) => `${f.table}:${f.cle}`)).toContain('comptes:28451');
  });

  it("refuse quand la fin d'exercice est déjà dans une période clôturée", async () => {
    const d = await exercice2026();
    await d.cloturerPeriode('2026-12-31');
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow(/période clôturée/);
    expect((await d.ecritures()).some((e) => e.id.startsWith('cl-') || e.id.startsWith('an-'))).toBe(false);
  });

  it("transaction unique : une panne après le verrou n'écrit rien", async () => {
    const d = await exercice2026();
    const avant = await d.ecritures();
    const original = d.cloturerPeriode.bind(d);
    vi.spyOn(d, 'cloturerPeriode').mockImplementation(async (date) => {
      await original(date);
      throw new Error('panne');
    });
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow('panne');
    expect(await d.ecritures()).toEqual(avant);
    expect(await d.dateCloture()).toBeNull();
    expect(await d.fileSync()).toEqual([]);
    expect((await d.parametres()).exercice.debut).toBe('2026-01-01');
  });

  it("l'exercice 2027 se clôture à son tour à partir de l'à-nouveau", async () => {
    const d = await exercice2026();
    await d.cloturerExercice(2_300_000);
    await d.ajouterOperation({
      date: '2027-02-01', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes',
      montantTTC: 50_000, repartition: [{ modeId: 'especes', montant: 50_000 }], source: 'saisie',
    });
    const proposition = await d.proposition(2_300_000);
    expect(proposition.stockInitial).toBe(2_300_000);
    const { resultat } = await d.cloturerExercice(2_300_000);
    expect(resultat).toBe(50_000 - 240_000);
    const an = (await d.ecritures()).find((e) => e.id === 'an-2028')!;
    expect(estEquilibree(an)).toBe(true);
    expect(solde(an.lignes, '571')).toBe(950_000);
    expect(solde(an.lignes, '2844')).toBe(-(120_986 + 240_000));
    expect((await d.parametres()).exercicesClotures).toEqual(['2026', '2027']);
  });

  it("proposition : calcule sans rien écrire", async () => {
    const d = await exercice2026();
    const p = await d.proposition(2_300_000);
    expect(p.exercice).toEqual({ debut: '2026-01-01', fin: '2026-12-31' });
    expect(p.resultatAvant).toBe(400_000);
    expect(p.resultatApres).toBe(579_014);
    expect(p.ecritures.map((e) => e.id)).toEqual(['cl-2026-stock-si', 'cl-2026-stock-sf', 'cl-2026-dot-immo-frigo']);
    expect(await d.fileSync()).toEqual([]);
  });

  it("le bilan d'ouverture ne peut plus être ressaisi après une clôture", async () => {
    // Sans bilan d'ouverture : seul l'à-nouveau 2027 (période ouverte) existe au journal AN.
    const d = await Depot.ouvrir(nouveau());
    await d.enregistrerParametres({ ...(await d.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
    await d.ajouterOperation({
      date: '2026-03-10', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes',
      montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
    });
    await d.cloturerExercice(0);
    await expect(d.enregistrerOuverture([{ compte: '571', montant: 1, sens: 'debit' }], '2027-01-01'))
      .rejects.toBeInstanceOf(ErreurSaisie);
    expect((await d.ecritures()).some((e) => e.id === 'an-2027')).toBe(true);
  });
});

describe('Depot.parametres — exercicesClotures', () => {
  it('vaut [] pour des paramètres enregistrés sans ce champ (plans 1 et 2)', async () => {
    const d = await Depot.ouvrir(nouveau());
    const { exercicesClotures: _x, ...anciens } = await d.parametres();
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-z', donnees: anciens }]);
    expect((await d.parametres()).exercicesClotures).toEqual([]);
  });
});
