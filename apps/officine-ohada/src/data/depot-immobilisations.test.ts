import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { Depot } from './depot';
import { estEquilibree } from '../domain/ecritures';
import type { Immobilisation } from '../domain/types';
import { exporterSauvegarde, restaurerSauvegarde } from '../export/sauvegarde';
import { ServeurMemoire } from '../sync/serveur-memoire';

const nouveau = () => 'immo-' + crypto.randomUUID();

const frigo: Immobilisation = {
  id: 'immo-frigo',
  libelle: 'Réfrigérateur à vaccins',
  compte: '2441',
  compteAmortissement: '2844',
  dateAcquisition: '2026-07-01',
  valeurOrigine: 1_200_000,
  dureeAnnees: 5,
};

/** Dépôt dont l'exercice ouvert est 2026, indépendamment de l'année courante. */
async function depot2026(nom = nouveau()): Promise<Depot> {
  const d = await Depot.ouvrir(nom);
  await d.enregistrerParametres({ ...(await d.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
  await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
  return d;
}

describe('Depot — registre des immobilisations', () => {
  it('enregistre un bien sans écriture et le met en file', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo);
    const [stocke] = await d.immobilisations();
    expect(stocke).toMatchObject(frigo);
    expect(await d.ecritures()).toHaveLength(0);
    expect(await d.fileSync()).toEqual([{ n: expect.any(Number), table: 'immobilisations', cle: frigo.id, maj: stocke.maj }]);
  });

  it('acquisition à crédit : écriture OD 2441 D / 481 C équilibrée, même maj, mise en file avec le bien', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo, { aCredit: true });
    const [ecriture] = await d.ecritures();
    expect(ecriture).toMatchObject({
      id: 'acq-immo-frigo',
      operationId: null,
      journal: 'OD',
      date: '2026-07-01',
      lignes: [
        { compte: '2441', debit: 1_200_000, credit: 0 },
        { compte: '481', debit: 0, credit: 1_200_000 },
      ],
    });
    expect(estEquilibree(ecriture)).toBe(true);
    const [immo] = await d.immobilisations();
    expect(ecriture.maj).toBe(immo.maj);
    const file = await d.fileSync();
    expect(file.map((f) => [f.table, f.cle, f.maj])).toEqual([
      ['immobilisations', frigo.id, immo.maj],
      ['ecritures', 'acq-immo-frigo', immo.maj],
    ]);
  });

  it('acquisition payée par un mode de paiement : crédit du compte du mode', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo, { modeId: 'banque' });
    expect((await d.ecritures())[0].lignes[1]).toEqual({ compte: '521', debit: 0, credit: 1_200_000 });
  });

  it('refuse une acquisition hors exercice ouvert, sans contrepartie ou au mode inconnu, sans rien écrire', async () => {
    const d = await depot2026();
    await expect(d.enregistrerImmobilisation({ ...frigo, dateAcquisition: '2025-12-31' }, { aCredit: true }))
      .rejects.toThrow(/exercice ouvert/);
    await expect(d.enregistrerImmobilisation(frigo, {})).rejects.toThrow(/mode de paiement/);
    await expect(d.enregistrerImmobilisation(frigo, { modeId: 'inconnu' })).rejects.toThrow(/mode de paiement/);
    await expect(d.enregistrerImmobilisation({ ...frigo, valeurOrigine: 0 })).rejects.toThrow(/valeur d'origine/);
    expect(await d.immobilisations()).toHaveLength(0);
    expect(await d.ecritures()).toHaveLength(0);
    expect(await d.fileSync()).toHaveLength(0);
  });

  it('modifier un bien régénère son écriture d\'acquisition (même identifiant)', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo, { aCredit: true });
    await d.enregistrerImmobilisation({ ...frigo, valeurOrigine: 1_500_000, compte: '2442', compteAmortissement: '2844' });
    const ecritures = await d.ecritures();
    expect(ecritures).toHaveLength(1);
    expect(ecritures[0].id).toBe('acq-immo-frigo');
    expect(ecritures[0].lignes).toEqual([
      { compte: '2442', debit: 1_500_000, credit: 0 },
      { compte: '481', debit: 0, credit: 1_500_000 },
    ]);
    expect(ecritures[0].maj).toBe((await d.immobilisations())[0].maj);
    // Changer la contrepartie : le mode de paiement remplace le 481.
    await d.enregistrerImmobilisation({ ...frigo }, { modeId: 'especes' });
    expect((await d.ecritures())[0].lignes[1]).toEqual({ compte: '571', debit: 0, credit: 1_200_000 });
  });

  it('période clôturée : l\'écriture d\'acquisition ne change plus, une sortie reste enregistrable', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo, { aCredit: true });
    await d.cloturerPeriode('2026-09-30');
    await expect(d.enregistrerImmobilisation({ ...frigo, valeurOrigine: 1_000_000 })).rejects.toThrow(/période clôturée/);
    await expect(d.enregistrerImmobilisation(frigo, { modeId: 'banque' })).rejects.toThrow(/période clôturée/);
    await expect(d.enregistrerImmobilisation({ ...frigo, id: 'autre', dateAcquisition: '2026-08-01' }, { aCredit: true }))
      .rejects.toThrow(/période clôturée/);
    const avant = (await d.ecritures())[0];
    await d.enregistrerImmobilisation({ ...frigo, dateSortie: '2026-12-15' });
    expect((await d.immobilisations())[0].dateSortie).toBe('2026-12-15');
    expect((await d.ecritures())[0]).toEqual(avant);
  });
});

describe('Depot — immobilisations et synchronisation', () => {
  it('toutMettreEnFile inclut les immobilisations', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo);
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.toutMettreEnFile();
    expect((await d.fileSync()).filter((f) => f.table === 'immobilisations').map((f) => f.cle)).toEqual([frigo.id]);
  });

  it('applique une immobilisation reçue et une version refusée par le serveur', async () => {
    const d = await depot2026();
    const maj = '999999999999990-0000-autre';
    expect(await d.appliquerDistants([{ table: 'immobilisations', cle: frigo.id, maj, donnees: { ...frigo, maj } }])).toBe(1);
    expect((await d.immobilisations())[0]).toMatchObject({ ...frigo, maj });
    await d.appliquerRefus([{ table: 'immobilisations', cle: frigo.id, motif: 'role_insuffisant' }],
      [{ table: 'immobilisations', cle: frigo.id, maj: '000000000000001-0000-s', donnees: null }]);
    expect(await d.immobilisations()).toHaveLength(0);
    expect((await d.refusSync())[0]).toMatchObject({ table: 'immobilisations', libelle: frigo.libelle });
  });

  it('un bien rend le dépôt non vide ; détacher l\'appareil l\'efface', async () => {
    const d = await depot2026();
    await d.enregistrerImmobilisation(frigo);
    expect(await d.estVide()).toBe(false);
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.ecrireMeta('officineId', 'off-1');
    await d.detacherOfficine();
    expect(await d.immobilisations()).toHaveLength(0);
  });

  it('le serveur mémoire refuse une immobilisation sans valeur ou date valide', async () => {
    const s = new ServeurMemoire();
    const maj = '000000000000001-0000-a';
    expect(await s.envoyer('off', [
      { table: 'immobilisations', cle: 'ok', maj, donnees: frigo },
      { table: 'immobilisations', cle: 'v', maj, donnees: { ...frigo, valeurOrigine: 10.5 } },
      { table: 'immobilisations', cle: 'd', maj, donnees: { ...frigo, dateAcquisition: '2026-13-01' } },
      { table: 'immobilisations', cle: 'suppr', maj, donnees: null },
    ])).toEqual([
      { table: 'immobilisations', cle: 'v', motif: 'changement_invalide' },
      { table: 'immobilisations', cle: 'd', motif: 'changement_invalide' },
    ]);
  });
});

describe('Depot — immobilisations, sauvegarde et migration', () => {
  it('exporterTout / importerTout conservent les biens', async () => {
    const source = await depot2026();
    await source.enregistrerImmobilisation(frigo, { aCredit: true });
    const cible = await Depot.ouvrir(nouveau());
    await cible.importerTout(await source.exporterTout());
    expect(await cible.immobilisations()).toEqual(await source.immobilisations());
    expect(await cible.fileSync()).toHaveLength(0);
  });

  it('la sauvegarde Excel a une feuille immobilisations, restaurée à l\'identique', async () => {
    const source = await depot2026();
    await source.enregistrerImmobilisation({ ...frigo, dateSortie: '2027-03-31' }, { aCredit: true });
    const fichier = await exporterSauvegarde(source);
    expect(XLSX.read(new Uint8Array(fichier), { type: 'array' }).SheetNames).toContain('immobilisations');
    const cible = await Depot.ouvrir(nouveau());
    await restaurerSauvegarde(cible, fichier);
    expect(await cible.immobilisations()).toEqual(await source.immobilisations());
  });

  it('restaure une sauvegarde antérieure, sans feuille immobilisations', async () => {
    const source = await depot2026();
    const wb = XLSX.read(new Uint8Array(await exporterSauvegarde(source)), { type: 'array' });
    delete wb.Sheets['immobilisations'];
    wb.SheetNames = wb.SheetNames.filter((n) => n !== 'immobilisations');
    const ancien = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const cible = await Depot.ouvrir(nouveau());
    await restaurerSauvegarde(cible, ancien);
    expect(await cible.immobilisations()).toHaveLength(0);
    expect((await cible.parametres()).exercice.debut).toBe('2026-01-01');
  });

  it('ouvre une base du plan 2 (version 2, sans table immobilisations)', async () => {
    const nom = nouveau();
    const modele = await depot2026();
    const tout = await modele.exporterTout();
    const v2 = new Dexie(nom);
    v2.version(1).stores({
      parametres: 'id', comptes: 'numero', categories: 'id',
      operations: 'id, date, type', ecritures: 'id, operationId, journal, date', meta: 'cle',
    });
    v2.version(2).stores({ file_sync: '++n, table, cle' });
    await v2.open();
    await v2.table('parametres').bulkPut(tout.parametres);
    await v2.table('meta').bulkPut(tout.meta);
    v2.close();
    const d = await Depot.ouvrir(nom);
    expect(await d.immobilisations()).toEqual([]);
    await d.enregistrerImmobilisation(frigo);
    expect(await d.immobilisations()).toHaveLength(1);
  });
});
