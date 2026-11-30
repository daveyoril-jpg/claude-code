import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Depot } from './depot';
import { ErreurSaisie } from '../domain/ecritures';
import { ServeurMemoire } from '../sync/serveur-memoire';
import { synchroniser } from '../sync/synchroniser';

const nouveau = () => 'n1-' + crypto.randomUUID();

describe('Depot — chiffres N-1 saisis', () => {
  it('absents : null ; enregistrés : relus et mis en file (meta n1:<année>)', async () => {
    const d = await Depot.ouvrir(nouveau());
    expect(await d.lireN1('2026')).toBeNull();
    await d.ecrireN1('2026', { TA: 40_000_000, RB: -500_000, XI: 0 });
    expect(await d.lireN1('2026')).toEqual({ TA: 40_000_000, RB: -500_000, XI: 0 });
    expect(await d.lireN1('2027')).toBeNull();
    expect((await d.fileSync()).map((f) => `${f.table}:${f.cle}`)).toEqual(['meta:n1:2026']);
  });

  it('refuse un code inconnu, un montant non entier ou une année invalide, sans rien écrire', async () => {
    const d = await Depot.ouvrir(nouveau());
    await expect(d.ecrireN1('2026', { ZZ: 1 })).rejects.toThrow(new ErreurSaisie('Rubrique inconnue : ZZ.'));
    await expect(d.ecrireN1('2026', { TA: 1.5 })).rejects.toThrow(
      new ErreurSaisie('Le montant de la rubrique TA doit être un nombre entier.'));
    await expect(d.ecrireN1('2026', { TA: Number.NaN })).rejects.toThrow(ErreurSaisie);
    await expect(d.ecrireN1('2026', { TA: '100' as unknown as number })).rejects.toThrow(ErreurSaisie);
    await expect(d.ecrireN1('26', { TA: 1 })).rejects.toThrow(new ErreurSaisie('Année invalide : 26.'));
    expect(await d.lireN1('2026')).toBeNull();
    expect(await d.fileSync()).toEqual([]);
  });

  it('une valeur stockée mal formée (reçue d’ailleurs) est ignorée à la lecture', async () => {
    const d = await Depot.ouvrir(nouveau());
    const maj = '999999999999990-0000-autre';
    await d.appliquerDistants([{ table: 'meta', cle: 'n1:2026', maj, donnees: { cle: 'n1:2026', valeur: { TA: 5, ZZ: 1, RA: 'x' } } }]);
    expect(await d.lireN1('2026')).toEqual({ TA: 5 });
    await d.appliquerDistants([{ table: 'meta', cle: 'n1:2025', maj, donnees: { cle: 'n1:2025', valeur: 'x' } }]);
    expect(await d.lireN1('2025')).toBeNull();
  });

  it('synchronisés entre appareils de la même officine', async () => {
    const serveur = new ServeurMemoire();
    const a = await Depot.ouvrir(nouveau());
    await a.ecrireMeta('officineId', 'off1');
    await a.toutMettreEnFile();
    await a.ecrireN1('2026', { TA: 40_000_000 });
    await synchroniser(a, serveur, 'off1');
    const b = await Depot.ouvrir(nouveau());
    await b.preparerAdhesion();
    await b.ecrireMeta('officineId', 'off1');
    await synchroniser(b, serveur, 'off1');
    expect(await b.lireN1('2026')).toEqual({ TA: 40_000_000 });

    await b.ecrireN1('2026', { TA: 41_000_000 });
    await synchroniser(b, serveur, 'off1');
    await synchroniser(a, serveur, 'off1');
    expect(await a.lireN1('2026')).toEqual({ TA: 41_000_000 });
  });

  it('toutMettreEnFile les inclut ; détacher l’appareil ou rejoindre une officine les efface', async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ecrireN1('2026', { TA: 1 });
    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.toutMettreEnFile();
    expect((await d.fileSync()).filter((f) => f.table === 'meta').map((f) => f.cle)).toEqual(['n1:2026']);

    await d.retirerDeFile((await d.fileSync()).map((f) => f.n!));
    await d.ecrireMeta('officineId', 'off-1');
    await d.detacherOfficine();
    expect(await d.lireN1('2026')).toBeNull();

    const e = await Depot.ouvrir(nouveau());
    await e.ecrireN1('2025', { TA: 1 });
    await e.preparerAdhesion();
    expect(await e.lireN1('2025')).toBeNull();
  });
});
