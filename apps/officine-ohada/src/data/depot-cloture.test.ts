import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { Depot } from './depot';
import { ErreurSaisie, estEquilibree } from '../domain/ecritures';
import { assemblerEtats } from '../etats/assembler';
import type { Immobilisation } from '../domain/types';
import { ServeurMemoire } from '../sync/serveur-memoire';
import { synchroniser } from '../sync/synchroniser';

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
    // Un seul maj pour toute la clôture : un autre appareil la reçoit ou la rejette d'un bloc.
    const majs = new Set((await d.fileSync()).map((f) => f.maj));
    expect(majs.size).toBe(1);
    const [maj] = majs;
    expect((await d.ecritures()).filter((e) => /^(cl|an)-/.test(e.id)).every((e) => e.maj === maj)).toBe(true);
    expect((await d.parametres()).maj).toBe(maj);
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

  it('société : bénéfice au 131, perte au 139 (comptes créés) ; compte de résultat au choix', async () => {
    const d = await exercice2026({ forme: 'societe' });
    await d.cloturerExercice(2_300_000);
    const an = (await d.ecritures()).find((e) => e.id === 'an-2027')!;
    expect(an.lignes.at(-1)).toEqual({ compte: '131', debit: 0, credit: 579_014 });
    expect((await d.comptes()).find((c) => c.numero === '131')).toMatchObject({ classe: 1 });

    const perte = await exercice2026({ forme: 'societe' });
    await perte.cloturerExercice(0);
    const anPerte = (await perte.ecritures()).find((e) => e.id === 'an-2027')!;
    expect(anPerte.lignes.at(-1)).toEqual({ compte: '139', debit: 1_720_986, credit: 0 });
    expect((await perte.comptes()).find((c) => c.numero === '139')).toMatchObject({ classe: 1 });
    expect((await perte.fileSync()).map((f) => `${f.table}:${f.cle}`)).toContain('comptes:139');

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
    // Verrou reçu d'un autre appareil : la clôture de période locale refuse la fin de l'exercice ouvert.
    const maj = '900000000000000-0000-x';
    await d.appliquerDistants([{ table: 'meta', cle: 'dateCloture', maj, donnees: { cle: 'dateCloture', valeur: '2026-12-31', maj } }]);
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow(/période clôturée/);
    expect((await d.ecritures()).some((e) => e.id.startsWith('cl-') || e.id.startsWith('an-'))).toBe(false);
  });

  it("transaction unique : une panne après le verrou n'écrit rien", async () => {
    const d = await exercice2026();
    const avant = await d.ecritures();
    const cible = d as unknown as { verrouiller: (date: string, maj: string) => Promise<void> };
    const original = cible.verrouiller.bind(d);
    vi.spyOn(cible, 'verrouiller').mockImplementation(async (date, maj) => {
      await original(date, maj);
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

  it('inventaire intermédiaire saisi en OD : bilan BB = stock compté, contrôles verts', async () => {
    const d = await exercice2026();
    await d.ajouterEcritureManuelle({
      date: '2026-06-30', libelle: 'Inventaire intermédiaire',
      lignes: [{ compte: '31', debit: 300_000, credit: 0 }, { compte: '6031', debit: 0, credit: 300_000 }],
    });
    const { resultat } = await d.cloturerExercice(2_500_000);
    expect(resultat).toBe(400_000 + 500_000 - 120_986);
    const [ecritures, comptes, parametres] = await Promise.all([d.ecritures(), d.comptes(), d.parametres()]);
    const etats = assemblerEtats(ecritures, comptes, [], parametres, { debut: '2026-01-01', fin: '2026-12-31' }, 'normal');
    expect(etats.bilan!.actif.find((l) => l.code === 'BB')!.net).toBe(2_500_000);
    expect(etats.compteResultat!.lignes.find((l) => l.code === 'XI')!.net).toBe(resultat);
    expect(etats.controles.filter((c) => !c.ok)).toEqual([]);
    expect(solde((await d.ecritures()).find((e) => e.id === 'an-2027')!.lignes, '31')).toBe(2_500_000);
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

describe('Depot.cloturerPeriode — fin de l\'exercice ouvert', () => {
  const message = 'La clôture au 31/12/2026 se fait par la clôture de l\'exercice (écran Clôture).';

  it('refuse la fin de l\'exercice ouvert et toute date postérieure, sans rien écrire', async () => {
    const d = await exercice2026();
    for (const date of ['2026-12-31', '2027-01-15']) {
      await expect(d.cloturerPeriode(date)).rejects.toThrow(ErreurSaisie);
      await expect(d.cloturerPeriode(date)).rejects.toThrow(message);
    }
    expect(await d.dateCloture()).toBeNull();
    expect(await d.fileSync()).toEqual([]);
  });

  it('accepte une date antérieure à la fin ; la clôture de l\'exercice reste possible', async () => {
    const d = await exercice2026();
    await d.cloturerPeriode('2026-12-30');
    expect(await d.dateCloture()).toBe('2026-12-30');
    await d.cloturerExercice(2_300_000);
    expect(await d.dateCloture()).toBe('2026-12-31');
    // Exercice suivant (2027) ouvert : sa fin est refusée à son tour.
    await expect(d.cloturerPeriode('2027-12-31')).rejects.toThrow(
      'La clôture au 31/12/2027 se fait par la clôture de l\'exercice (écran Clôture).');
    await d.cloturerPeriode('2027-06-30');
    expect(await d.dateCloture()).toBe('2027-06-30');
  });
});

describe('Exercices clôturés : dates réelles', () => {
  const venteDu = (d: Depot, date: string, montant: number) => d.ajouterOperation({
    date, type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes',
    montantTTC: montant, repartition: [{ modeId: 'especes', montant }], source: 'saisie',
  });

  it('enregistre les dates de chaque exercice clôturé', async () => {
    const d = await exercice2026();
    expect((await d.parametres()).exercicesDates).toEqual({});
    await d.cloturerExercice(2_300_000);
    await d.cloturerExercice(2_300_000);
    expect((await d.parametres()).exercicesDates).toEqual({
      2026: { debut: '2026-01-01', fin: '2026-12-31' },
      2027: { debut: '2027-01-01', fin: '2027-12-31' },
    });
  });

  it("premier exercice de 18 mois : l'exercice suivant reprend toutes ses écritures en N-1", async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.enregistrerParametres({ ...(await d.parametres()), exercice: { debut: '2026-01-01', fin: '2027-06-30' } });
    await venteDu(d, '2026-03-10', 1_000_000);
    await venteDu(d, '2027-03-10', 500_000);
    await d.cloturerExercice(0);
    const p = await d.parametres();
    expect(p.exercice).toEqual({ debut: '2027-07-01', fin: '2028-06-30' });
    expect(p.exercicesDates).toEqual({ 2027: { debut: '2026-01-01', fin: '2027-06-30' } });
    const etats = assemblerEtats(await d.ecritures(), await d.comptes(), [], p, p.exercice, 'normal');
    expect(etats.compteResultat!.lignes.find((l) => l.code === 'XI')!.netN1).toBe(1_500_000);
    expect(etats.bilan!.passif.find((l) => l.code === 'CJ')!.netN1).toBe(1_500_000);
    expect(etats.bilan!.actif.find((l) => l.code === 'BS')!.netN1).toBe(1_500_000);
    expect(etats.tft!.lignes.find((l) => l.code === 'ZH')!.netN1).toBe(1_500_000);
    expect(etats.controles.filter((c) => !c.ok)).toEqual([]);
  });

  it('exercicesDates vaut {} pour des paramètres enregistrés sans ce champ (plans 1 et 2)', async () => {
    const d = await Depot.ouvrir(nouveau());
    const { exercicesDates: _x, ...anciens } = await d.parametres();
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-z', donnees: anciens }]);
    expect((await d.parametres()).exercicesDates).toEqual({});
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-zz', donnees: {
      ...anciens, exercicesDates: { 2025: { debut: '2025-01-01', fin: '2025-12-31' }, 2024: 'faux', 2023: { debut: 1 } },
    } }]);
    expect((await d.parametres()).exercicesDates).toEqual({ 2025: { debut: '2025-01-01', fin: '2025-12-31' } });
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

describe('Depot.parametres — identite', () => {
  it('prend les valeurs par défaut pour des paramètres enregistrés sans ce champ (plans 1 et 2)', async () => {
    const d = await Depot.ouvrir(nouveau());
    const { identite: _x, ...anciens } = await d.parametres();
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-z', donnees: anciens }]);
    expect((await d.parametres()).identite).toEqual({
      raisonSociale: '', nif: '', rccm: '', adresse: '', ville: 'Lastoursville', exploitant: '',
    });
  });

  it('complète une identité partielle sans écraser les champs présents', async () => {
    const d = await Depot.ouvrir(nouveau());
    const p = await d.parametres();
    const donnees = { ...p, identite: { raisonSociale: 'Pharmacie de la Lolo' } };
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-z', donnees }]);
    expect((await d.parametres()).identite).toMatchObject({ raisonSociale: 'Pharmacie de la Lolo', ville: 'Lastoursville', nif: '' });
  });

  it("vide un champ d'identité qui n'est pas du texte (données distantes)", async () => {
    const d = await Depot.ouvrir(nouveau());
    const p = await d.parametres();
    const donnees = { ...p, identite: { raisonSociale: 42, nif: null, rccm: { x: 1 }, adresse: 'Mitendi', ville: false } };
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-z', donnees }]);
    expect((await d.parametres()).identite).toEqual({
      raisonSociale: '', nif: '', rccm: '', adresse: 'Mitendi', ville: '', exploitant: '',
    });
  });

  it('identité qui n\'est pas un objet : valeurs par défaut', async () => {
    const d = await Depot.ouvrir(nouveau());
    const p = await d.parametres();
    await d.appliquerDistants([{ table: 'parametres', cle: 'courant', maj: '999999999999999-0000-z', donnees: { ...p, identite: 'x' } }]);
    expect((await d.parametres()).identite.ville).toBe('Lastoursville');
  });
});

describe('Depot.cloturerExercice — préalables', () => {
  it('premier exercice : refuse les écritures antérieures au début, hors bilan d\'ouverture', async () => {
    const d = await exercice2026();
    for (const [date, libelle] of [['2025-12-20', 'Vente oubliée'], ['2025-11-02', 'Achat oublié']]) {
      await d.ajouterOperation({
        date, type: 'vente_jour', categorieId: 'vente_medicaments', libelle,
        montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
      });
    }
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow(
      "Écritures antérieures au début de l'exercice : 02/11/2025 Achat oublié ; 20/12/2025 Vente oubliée.",
    );
    expect(await d.dateCloture()).toBeNull();
  });

  it('en ligne : refuse tant que la file n\'est pas vide ou que des refus restent à voir', async () => {
    const d = await exercice2026();
    await d.ecrireMeta('officineId', 'off-1');
    await d.ajouterOperation({
      date: '2026-12-01', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'En attente',
      montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
    });
    const message = "Synchronisez d'abord : des modifications ne sont pas encore envoyées ou ont été refusées.";
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow(message);

    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.appliquerRefus([{ table: 'operations', cle: 'x', motif: 'periode_cloturee' }], []);
    await expect(d.cloturerExercice(2_300_000)).rejects.toThrow(message);

    await d.effacerRefus();
    await expect(d.cloturerExercice(2_300_000)).resolves.toEqual({ resultat: 580_014 });
  });

  it('en local : une file non vide ne bloque pas la clôture', async () => {
    const d = await exercice2026();
    await d.ajouterOperation({
      date: '2026-12-01', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Locale',
      montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
    });
    expect((await d.fileSync()).length).toBeGreaterThan(0);
    await expect(d.cloturerExercice(2_300_000)).resolves.toEqual({ resultat: 580_014 });
  });
});

describe('Clôtures concurrentes de deux appareils', () => {
  /** Deux appareils de la même officine, synchronisés, qui clôturent 2026 hors ligne avec des stocks différents. */
  async function deuxClotures(): Promise<{ a: Depot; b: Depot; serveur: ServeurMemoire }> {
    const serveur = new ServeurMemoire();
    const a = await exercice2026();
    await a.ecrireMeta('officineId', 'off1');
    await a.toutMettreEnFile();
    await synchroniser(a, serveur, 'off1');
    const b = await Depot.ouvrir(nouveau());
    await b.preparerAdhesion();
    await b.ecrireMeta('officineId', 'off1');
    await synchroniser(b, serveur, 'off1');
    expect((await b.parametres()).exercice.debut).toBe('2026-01-01');
    await a.cloturerExercice(2_300_000);
    await b.cloturerExercice(1_000_000);
    return { a, b, serveur };
  }

  const cloture = async (d: Depot) => (await d.ecritures())
    .filter((e) => /^(cl|an)-/.test(e.id))
    .map(({ maj: _m, ...e }) => e)
    .sort((x, y) => (x.id < y.id ? -1 : 1));

  for (const premier of ['a', 'b'] as const) {
    it(`convergent vers la clôture reçue la première par le serveur (${premier} d'abord)`, async () => {
      const { a, b, serveur } = await deuxClotures();
      const [gagnant, perdant] = premier === 'a' ? [a, b] : [b, a];
      const stockGagnant = premier === 'a' ? 2_300_000 : 1_000_000;
      const attendu = await cloture(gagnant);
      await synchroniser(gagnant, serveur, 'off1');
      await synchroniser(perdant, serveur, 'off1');
      await synchroniser(gagnant, serveur, 'off1');
      expect(await cloture(perdant)).toEqual(attendu);
      expect(await cloture(gagnant)).toEqual(attendu);
      const an = attendu.find((e) => e.id === 'an-2027')!;
      expect(solde(an.lignes, '31')).toBe(stockGagnant);
      expect(solde(attendu.find((e) => e.id === 'cl-2026-stock-sf')!.lignes, '31')).toBe(stockGagnant);
      for (const d of [a, b]) {
        expect(await d.fileSync()).toEqual([]);
        expect((await d.parametres()).exercicesClotures).toEqual(['2026']);
        expect(await d.dateCloture()).toBe('2026-12-31');
      }
    });
  }
});
