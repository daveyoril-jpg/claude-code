import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { Depot } from './depot';
import { MAJ_DEFAUT } from '../sync/horloge';
import { exporterSauvegarde, restaurerSauvegarde } from '../export/sauvegarde';
import type { Operation } from '../domain/types';
import { ErreurSaisie } from '../domain/ecritures';

const vente: Omit<Operation, 'id'> = {
  date: '2026-03-05',
  type: 'vente_jour',
  categorieId: 'vente_medicaments',
  libelle: 'Ventes du jour',
  montantTTC: 200000,
  repartition: [{ modeId: 'especes', montant: 200000 }],
  source: 'saisie',
};

const nouveau = () => 't-' + crypto.randomUUID();

describe('Depot — métadonnées de synchronisation', () => {
  it("met une opération et son écriture en file avec le même maj, puis leur suppression", async () => {
    const d = await Depot.ouvrir(nouveau());
    const op = await d.ajouterOperation(vente);
    const file = await d.fileSync();
    expect(file.map((f) => f.table).sort()).toEqual(['ecritures', 'operations']);
    expect(new Set(file.map((f) => f.maj)).size).toBe(1);
    const [ecriture] = await d.ecritures();
    expect(ecriture.maj).toBe(file[0].maj);
    expect((await d.operations())[0].maj).toBe(file[0].maj);
    expect(file.find((f) => f.table === 'ecritures')?.cle).toBe(ecriture.id);

    await d.supprimerOperation(op.id);
    expect((await d.fileSync()).filter((f) => f.cle === op.id)).toHaveLength(2); // ajout + suppression
    expect((await d.fileSync()).filter((f) => f.cle === ecriture.id)).toHaveLength(2);
    const suppression = (await d.fileSync()).slice(-2);
    expect(new Set(suppression.map((f) => f.maj)).size).toBe(1);
    expect(suppression[0].maj > file[0].maj).toBe(true);
  });

  it("les clés meta locales ne sont pas mises en file, la clôture l'est", async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ecrireMeta('correspondance:x', {});
    expect((await d.fileSync()).some((f) => f.table === 'meta' && f.cle === 'correspondance:x')).toBe(false);
    await d.cloturerPeriode('2026-01-31');
    expect((await d.fileSync()).filter((f) => f.table === 'meta').map((f) => f.cle)).toEqual(['dateCloture']);
    expect(await d.fileSync()).toHaveLength(1);
  });

  it("une saisie refusée n'ajoute rien à la file", async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ajouterOperation(vente);
    const avant = (await d.fileSync()).length;
    await expect(d.ajouterOperation({ ...vente, repartition: [] })).rejects.toThrow();
    await d.cloturerPeriode('2026-03-31');
    const apresCloture = (await d.fileSync()).length;
    expect(apresCloture).toBe(avant + 1);
    await expect(d.ajouterOperation(vente)).rejects.toThrow(/période clôturée/);
    await expect(d.cloturerPeriode('2026-01-01')).rejects.toThrow();
    expect((await d.fileSync()).length).toBe(apresCloture);
  });

  it("modifier garde l'identifiant de l'écriture et met les deux en file", async () => {
    const d = await Depot.ouvrir(nouveau());
    const op = await d.ajouterOperation(vente);
    const [avant] = await d.ecritures();
    await d.modifierOperation({ ...op, montantTTC: 250000, repartition: [{ modeId: 'especes', montant: 250000 }] });
    const [apres] = await d.ecritures();
    expect(apres.id).toBe(avant.id);
    expect(apres.lignes[0].debit).toBe(250000);
    const derniers = (await d.fileSync()).slice(-2);
    expect(derniers.map((f) => `${f.table}:${f.cle}`).sort()).toEqual([`ecritures:${avant.id}`, `operations:${op.id}`]);
    expect(derniers[0].maj).toBe(derniers[1].maj);
    expect(apres.maj).toBe(derniers[0].maj);
    // seul le libellé change : même id aussi
    await d.modifierOperation({ ...op, libelle: 'Autre libellé' });
    expect((await d.ecritures()).map((e) => e.id)).toEqual([avant.id]);
  });

  it('paramètres, compte, catégorie et ouverture sont mis en file', async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.enregistrerParametres({ ...(await d.parametres()), tauxTVA: 18 });
    await d.enregistrerCompte({ numero: '6011', libelle: 'Achats test', classe: 6 });
    const cat = (await d.categories())[0];
    await d.enregistrerCategorie({ ...cat, libelle: 'Renommée' });
    await d.enregistrerOuverture([{ compte: '521', montant: 1000, sens: 'debit' }], '2026-01-01');
    const [an1] = await d.ecritures();
    await d.enregistrerOuverture([{ compte: '571', montant: 500, sens: 'debit' }], '2026-01-01');
    const [an2] = await d.ecritures();
    const cles = (await d.fileSync()).map((f) => `${f.table}:${f.cle}`);
    // L'écriture d'ouverture a un identifiant fixe : la ressaisir la remplace.
    expect([an1.id, an2.id]).toEqual(['ouverture', 'ouverture']);
    expect(cles).toEqual(['parametres:courant', 'comptes:6011', `categories:${cat.id}`, 'ecritures:ouverture', 'ecritures:ouverture']);
    expect((await d.parametres()).maj).toBe((await d.fileSync())[0].maj);
  });

  it("ressaisir l'ouverture supprime une ancienne écriture AN à identifiant aléatoire", async () => {
    const source = await Depot.ouvrir(nouveau());
    await source.enregistrerOuverture([{ compte: '521', montant: 1000, sens: 'debit' }], '2026-01-01');
    const tout = await source.exporterTout();
    const d = await Depot.ouvrir(nouveau());
    await d.importerTout({ ...tout, ecritures: tout.ecritures.map((e) => ({ ...e, id: 'ancienne-an' })) });
    await d.enregistrerOuverture([{ compte: '571', montant: 500, sens: 'debit' }], '2026-01-01');
    expect((await d.ecritures()).map((e) => e.id)).toEqual(['ouverture']);
    expect((await d.fileSync()).map((f) => `${f.table}:${f.cle}`).sort()).toEqual(['ecritures:ancienne-an', 'ecritures:ouverture']);
  });

  it("refuse de restaurer une sauvegarde sur un appareil rattaché à une officine", async () => {
    const source = await Depot.ouvrir(nouveau());
    await source.ajouterOperation(vente);
    const fichier = await exporterSauvegarde(source);
    const d = await Depot.ouvrir(nouveau());
    await d.ecrireMeta('officineId', 'off-1');
    const message = 'Détachez d\'abord cet appareil de l\'officine pour restaurer une sauvegarde.';
    await expect(restaurerSauvegarde(d, fichier)).rejects.toThrow(message);
    await expect(restaurerSauvegarde(d, fichier)).rejects.toBeInstanceOf(ErreurSaisie);
    await expect(d.importerTout(await source.exporterTout())).rejects.toThrow(message);
    expect(await d.estVide()).toBe(true);
  });

  it("les valeurs par défaut ne sont pas mises en file et portent le maj « défaut »", async () => {
    const d = await Depot.ouvrir(nouveau());
    expect(await d.fileSync()).toHaveLength(0);
    expect((await d.parametres()).maj).toBe(MAJ_DEFAUT);
    expect((await d.comptes()).every((c) => c.maj === MAJ_DEFAUT)).toBe(true);
    expect((await d.categories()).every((c) => c.maj === MAJ_DEFAUT)).toBe(true);
  });

  it("l'identifiant d'appareil est créé une fois et sert à l'horloge", async () => {
    const nom = nouveau();
    const d = await Depot.ouvrir(nom);
    const id = await d.appareilId();
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await (await Depot.ouvrir(nom)).appareilId()).toBe(id);
    await d.ajouterOperation(vente);
    expect((await d.fileSync())[0].maj.endsWith('-' + id)).toBe(true);
  });

  it("l'horloge reprend après le plus grand maj stocké à la réouverture", async () => {
    const nom = nouveau();
    const d = await Depot.ouvrir(nom);
    await d.ajouterOperation(vente);
    const futur = '999999999999999-0000-autre';
    await d.ecrireMeta('dateCloture', '2026-01-31'); // passe aussi par l'horloge
    const op = (await d.operations())[0];
    // simule une version distante reçue, plus récente que l'horloge locale
    await new Dexie(nom).open().then(async (db) => {
      await db.table('operations').put({ ...op, maj: futur });
      db.close();
    });
    const d2 = await Depot.ouvrir(nom);
    await d2.modifierOperation({ ...op, libelle: 'Après réception' });
    expect((await d2.operations())[0].maj > futur).toBe(true);
  });

  it('retire des entrées et remet tout en file pour un premier envoi', async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ajouterOperation(vente);
    await d.ecrireMeta('correspondance:y', 1);
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    expect(await d.fileSync()).toHaveLength(0);
    await d.cloturerPeriode('2026-01-31');
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));

    await d.toutMettreEnFile();
    const file = await d.fileSync();
    const parTable = (t: string) => file.filter((f) => f.table === t).length;
    expect(parTable('parametres')).toBe(1);
    expect(parTable('comptes')).toBe((await d.comptes()).length);
    expect(parTable('categories')).toBe((await d.categories()).length);
    expect(parTable('operations')).toBe(1);
    expect(parTable('ecritures')).toBe(1);
    expect(file.filter((f) => f.table === 'meta').map((f) => f.cle)).toEqual(['dateCloture']);
    const op = (await d.operations())[0];
    expect(file.find((f) => f.cle === op.id)?.maj).toBe(op.maj);
  });

  it("la restauration n'ajoute rien à la file et garde l'identifiant de l'appareil", async () => {
    const source = await Depot.ouvrir(nouveau());
    await source.ajouterOperation(vente);
    await source.cloturerPeriode('2026-01-31');
    const tout = await source.exporterTout();
    const cible = await Depot.ouvrir(nouveau());
    const idCible = await cible.appareilId();
    await cible.importerTout(tout);
    expect(await cible.fileSync()).toHaveLength(0);
    expect(await cible.appareilId()).toBe(idCible);
    expect((await cible.operations())[0].maj).toBe((await source.operations())[0].maj);
  });

  it('la sauvegarde Excel conserve maj, sans file ni identifiant d\'appareil source', async () => {
    const source = await Depot.ouvrir(nouveau());
    await source.ajouterOperation(vente);
    const cible = await Depot.ouvrir(nouveau());
    const idCible = await cible.appareilId();
    await restaurerSauvegarde(cible, await exporterSauvegarde(source));
    expect((await cible.operations()).map((o) => o.maj)).toEqual((await source.operations()).map((o) => o.maj));
    expect((await cible.ecritures()).map((e) => e.maj)).toEqual((await source.ecritures()).map((e) => e.maj));
    expect(await cible.fileSync()).toHaveLength(0);
    expect(await cible.appareilId()).toBe(idCible);
  });

  it("ouvre une base du plan 1 (sans maj) : la migration pose maj partout", async () => {
    const nom = nouveau();
    const v1 = new Dexie(nom);
    v1.version(1).stores({
      parametres: 'id', comptes: 'numero', categories: 'id',
      operations: 'id, date, type', ecritures: 'id, operationId, journal, date', meta: 'cle',
    });
    const plan1 = await Depot.ouvrir('modele-' + crypto.randomUUID());
    await plan1.ajouterOperation(vente);
    const tout = await plan1.exporterTout();
    const sansMaj = <T extends { maj?: string }>(l: T[]) => l.map(({ maj: _m, ...r }) => r);
    await v1.open();
    await v1.table('parametres').bulkPut(sansMaj(tout.parametres));
    await v1.table('comptes').bulkPut(sansMaj(tout.comptes));
    await v1.table('categories').bulkPut(sansMaj(tout.categories));
    await v1.table('operations').bulkPut(sansMaj(tout.operations));
    await v1.table('ecritures').bulkPut(sansMaj(tout.ecritures));
    await v1.table('meta').bulkPut([{ cle: 'initialise', valeur: true }, { cle: 'dateCloture', valeur: '2026-01-31' }]);
    v1.close();

    const d = await Depot.ouvrir(nom);
    const migre = await d.exporterTout();
    const lignes = [...migre.parametres, ...migre.comptes, ...migre.categories, ...migre.operations, ...migre.ecritures, ...migre.meta];
    expect(lignes.every((l) => /^\d{15}-\d{4}-.+$/.test(l.maj) && l.maj !== MAJ_DEFAUT)).toBe(true);
    expect(await d.operations()).toHaveLength(1);
    expect(await d.dateCloture()).toBe('2026-01-31');
    const id = await d.appareilId();
    expect(migre.operations[0].maj.endsWith('-' + id)).toBe(true);
    expect(await d.fileSync()).toHaveLength(0);
  });
});

describe('Depot — détacher l\'appareil de l\'officine', () => {
  it('refuse tant que la file d\'envoi n\'est pas vide', async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ajouterOperation(vente);
    await d.ecrireMeta('officineId', 'off-1');
    await expect(d.detacherOfficine()).rejects.toThrow(
      'Des modifications ne sont pas encore envoyées. Reconnectez-vous et synchronisez d\'abord.',
    );
    expect(await d.operations()).toHaveLength(1);
    expect(await d.lireMeta('officineId')).toBe('off-1');
  });

  it('retire les données de l\'officine et les clés de synchronisation, remet les valeurs par défaut', async () => {
    const nom = nouveau();
    const d = await Depot.ouvrir(nom);
    const appareil = await d.appareilId();
    await d.ajouterOperation(vente);
    await d.enregistrerParametres({ ...(await d.parametres()), tauxTVA: 10 });
    await d.cloturerPeriode('2026-01-31');
    for (const [cle, valeur] of [['officineId', 'off-1'], ['roleOfficine', 'saisie'], ['curseurSync', 12], ['refusSync', []]] as const) {
      await d.ecrireMeta(cle, valeur);
    }
    await d.retirerDeFile((await d.fileSync()).map((e) => e.n!));
    await d.detacherOfficine();
    expect(await d.estVide()).toBe(true);
    expect((await d.parametres()).tauxTVA).toBe(18);
    expect((await d.parametres()).maj).toBe(MAJ_DEFAUT);
    expect((await d.comptes()).length).toBeGreaterThan(0);
    expect((await d.categories()).length).toBeGreaterThan(0);
    expect(await d.dateCloture()).toBeNull();
    for (const cle of ['officineId', 'roleOfficine', 'curseurSync', 'refusSync']) expect(await d.lireMeta(cle)).toBeUndefined();
    expect(await d.appareilId()).toBe(appareil);
    expect(await d.fileSync()).toHaveLength(0);
    const rouvert = await Depot.ouvrir(nom);
    expect(await rouvert.estVide()).toBe(true);
  });
});
