import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Depot } from '../data/depot';
import { ErreurSaisie } from '../domain/ecritures';
import type { Operation } from '../domain/types';
import type { Changement, CleEnregistrement, Refus, ServeurDistant } from './serveur';
import { ErreurReseau, ServeurMemoire } from './serveur-memoire';
import { synchroniser } from './synchroniser';
import { MAJ_DEFAUT } from './horloge';

const vente: Omit<Operation, 'id'> = {
  date: '2026-03-05',
  type: 'vente_jour',
  categorieId: 'vente_medicaments',
  libelle: 'Ventes du jour',
  montantTTC: 200000,
  repartition: [{ modeId: 'especes', montant: 200000 }],
  source: 'saisie',
};

const nouveau = () => 's-' + crypto.randomUUID();

/** Serveur qui enregistre les lots envoyés et peut paginer petit ou échouer au n-ième `recevoir` ou à `lire`. */
class ServeurEspion implements ServeurDistant {
  lots: Changement[][] = [];
  appelsRecevoir = 0;
  constructor(
    readonly interne: ServeurMemoire,
    private readonly options: {
      limite?: number;
      echecRecevoir?: number;
      echecLire?: boolean;
      pendantEnvoi?: () => Promise<void>;
      pendantRecevoir?: () => Promise<void>;
    } = {},
  ) {}
  async envoyer(officineId: string, changements: Changement[]): Promise<Refus[]> {
    this.lots.push(changements);
    const action = this.options.pendantEnvoi;
    this.options.pendantEnvoi = undefined;
    if (action) await action();
    return this.interne.envoyer(officineId, changements);
  }
  async recevoir(officineId: string, curseur: number | null, limite: number) {
    this.appelsRecevoir += 1;
    if (this.appelsRecevoir === this.options.echecRecevoir) throw new ErreurReseau();
    const action = this.options.pendantRecevoir;
    this.options.pendantRecevoir = undefined;
    if (action) await action();
    return this.interne.recevoir(officineId, curseur, this.options.limite ?? limite);
  }
  async lire(officineId: string, cles: CleEnregistrement[]) {
    if (this.options.echecLire) throw new ErreurReseau();
    return this.interne.lire(officineId, cles);
  }
}

let serveur: ServeurMemoire;
let tel: Depot;
let ordi: Depot;
const sync = (d: Depot) => synchroniser(d, serveur, 'off1');
const tout = async () => (await serveur.recevoir('off1', null, 100000)).changements;

beforeEach(async () => {
  // Horloge système strictement croissante : « plus tard » dans un test l'est vraiment, sans dépendre de la vitesse.
  let t = 1_800_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => (t += 1));
  serveur = new ServeurMemoire();
  tel = await Depot.ouvrir(nouveau());
  ordi = await Depot.ouvrir(nouveau());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('synchroniser', () => {
  it("envoie une vente du téléphone, l'ordinateur la reçoit avec son écriture", async () => {
    const op = await tel.ajouterOperation(vente);
    expect(await sync(tel)).toEqual({ envoyes: 2, recus: 0, refuses: 0 }); // ses propres versions reviennent, ignorées
    expect(await tel.fileSync()).toHaveLength(0);
    expect(await sync(ordi)).toEqual({ envoyes: 0, recus: 2, refuses: 0 });
    const [recue] = await ordi.operations();
    expect(recue).toEqual(op);
    expect(await ordi.ecritures()).toEqual(await tel.ecritures());
    expect(await ordi.fileSync()).toHaveLength(0); // une version reçue n'est pas renvoyée
    expect(await sync(ordi)).toEqual({ envoyes: 0, recus: 0, refuses: 0 });
  });

  it('Review Focus 1 : modifications concurrentes, la plus récente gagne, une seule écriture', async () => {
    const op = await tel.ajouterOperation(vente);
    await sync(tel);
    await sync(ordi);
    const [opOrdi] = await ordi.operations();
    await tel.modifierOperation({ ...op, libelle: 'Tel' }); // hors ligne
    await ordi.modifierOperation({ ...opOrdi, libelle: 'Ordi' }); // plus tard
    await sync(tel);
    await sync(ordi);
    await sync(tel);
    for (const d of [tel, ordi]) {
      expect((await d.operations())[0].libelle).toBe('Ordi');
      const ecs = (await d.ecritures()).filter((e) => e.operationId === op.id);
      expect(ecs).toHaveLength(1);
      expect(ecs[0].libelle).toBe('Ordi');
      expect(await d.fileSync()).toHaveLength(0);
    }
  });

  it("Review Focus 2 : suppression contre modification plus récente, l'opération et son écriture restent ensemble", async () => {
    const op = await tel.ajouterOperation(vente);
    await sync(tel);
    await sync(ordi);
    await tel.supprimerOperation(op.id);
    await ordi.modifierOperation({ ...op, libelle: 'Corrigée' }); // ordi plus récent
    await sync(tel);
    await sync(ordi);
    await sync(tel);
    for (const d of [tel, ordi]) {
      const ops = (await d.operations()).filter((o) => o.id === op.id);
      const ecs = (await d.ecritures()).filter((e) => e.operationId === op.id);
      expect(ops.length).toBe(ecs.length);
      expect(ops).toHaveLength(1);
      expect(ops[0].libelle).toBe('Corrigée');
    }
  });

  it('Review Focus 2 bis : une suppression plus récente efface les deux partout', async () => {
    const op = await tel.ajouterOperation(vente);
    await sync(tel);
    await sync(ordi);
    await ordi.modifierOperation({ ...op, libelle: 'Corrigée' });
    await tel.supprimerOperation(op.id); // tel plus récent
    await sync(ordi);
    await sync(tel);
    await sync(ordi);
    for (const d of [tel, ordi]) {
      expect((await d.operations()).filter((o) => o.id === op.id)).toHaveLength(0);
      expect((await d.ecritures()).filter((e) => e.operationId === op.id)).toHaveLength(0);
    }
  });

  it("une suppression en file l'emporte sur une version distante plus ancienne reçue entre-temps", async () => {
    const op = await tel.ajouterOperation(vente);
    await sync(tel);
    await sync(ordi);
    await ordi.modifierOperation({ ...op, libelle: 'Ordi' }); // t2
    await sync(ordi); // le serveur tient la version t2
    // tel envoie (rien), puis supprime (t3) juste avant de tirer la version t2
    const espion = new ServeurEspion(serveur, { pendantRecevoir: () => tel.supprimerOperation(op.id) });
    expect((await synchroniser(tel, espion, 'off1')).recus).toBe(0);
    expect(await tel.operations()).toHaveLength(0);
    expect(await tel.ecritures()).toHaveLength(0);
    await sync(tel);
    await sync(ordi);
    for (const d of [tel, ordi]) {
      expect((await d.operations()).filter((o) => o.id === op.id)).toHaveLength(0);
      expect((await d.ecritures()).filter((e) => e.operationId === op.id)).toHaveLength(0);
    }
  });

  it('Review Focus 4 : coupure réseau, la file reste, renvoi sans doublon côté serveur', async () => {
    await tel.ajouterOperation(vente);
    await tel.ajouterOperation({ ...vente, date: '2026-03-06' });
    serveur.couper(true);
    await expect(synchroniser(tel, serveur, 'off1')).rejects.toBeInstanceOf(ErreurReseau);
    expect((await tel.fileSync()).length).toBeGreaterThan(0);
    serveur.couper(false);
    await synchroniser(tel, serveur, 'off1');
    expect(await tel.fileSync()).toHaveLength(0);
    // Renvoyer tout (comme après une réception perdue) ne crée pas de doublon.
    await tel.toutMettreEnFile();
    await sync(tel);
    const changements = await tout();
    const cles = changements.map((c) => `${c.table}:${c.cle}`);
    expect(new Set(cles).size).toBe(cles.length);
    expect(changements.filter((c) => c.table === 'operations')).toHaveLength(2);
    expect(changements.filter((c) => c.table === 'ecritures')).toHaveLength(2);
  });

  it("coupure pendant la réception : le curseur garde les lots déjà appliqués, la reprise termine", async () => {
    for (let i = 0; i < 3; i++) await tel.ajouterOperation({ ...vente, libelle: `V${i}` });
    await sync(tel);
    const espion = new ServeurEspion(serveur, { limite: 2, echecRecevoir: 2 });
    await expect(synchroniser(ordi, espion, 'off1')).rejects.toBeInstanceOf(ErreurReseau);
    expect(await ordi.lireMeta('curseurSync')).toBe(2);
    expect((await ordi.operations()).length + (await ordi.ecritures()).length).toBe(2);
    const reprise = new ServeurEspion(serveur, { limite: 2 });
    expect(await synchroniser(ordi, reprise, 'off1')).toEqual({ envoyes: 0, recus: 4, refuses: 0 });
    expect((await synchroniser(ordi, new ServeurEspion(serveur), 'off1')).recus).toBe(0);
    expect(await ordi.operations()).toHaveLength(3);
    expect(await ordi.ecritures()).toHaveLength(3);
    expect(reprise.appelsRecevoir).toBe(3); // 2 + 2 puis lot vide
  });

  it("ne retire de la file que ce qui a été envoyé : une saisie pendant l'envoi reste en file", async () => {
    await tel.ajouterOperation(vente);
    const espion = new ServeurEspion(serveur, {
      pendantEnvoi: async () => tel.enregistrerParametres({ ...(await tel.parametres()), tauxTVA: 19 }),
    });
    await synchroniser(tel, espion, 'off1');
    const file = await tel.fileSync();
    expect(file.map((f) => `${f.table}:${f.cle}`)).toEqual(['parametres:courant']);
    await sync(tel);
    expect(await tel.fileSync()).toHaveLength(0);
    await sync(ordi);
    expect((await ordi.parametres()).tauxTVA).toBe(19);
  });

  it('plusieurs entrées pour une même clé : un seul changement, la version courante', async () => {
    const op = await tel.ajouterOperation(vente);
    await tel.modifierOperation({ ...op, libelle: 'Deux' });
    await tel.modifierOperation({ ...op, libelle: 'Trois' });
    const espion = new ServeurEspion(serveur);
    expect((await synchroniser(tel, espion, 'off1')).envoyes).toBe(2);
    const [lot] = espion.lots;
    const envoyeOp = lot.find((c) => c.table === 'operations')!;
    const [courante] = await tel.operations();
    expect(envoyeOp.maj).toBe(courante.maj);
    expect(envoyeOp.donnees).toEqual(courante);
    expect(lot.find((c) => c.table === 'ecritures')!.maj).toBe(courante.maj);
  });

  it("une suppression part avec donnees null et le maj le plus récent de la file", async () => {
    const op = await tel.ajouterOperation(vente);
    await tel.supprimerOperation(op.id);
    const espion = new ServeurEspion(serveur);
    await synchroniser(tel, espion, 'off1');
    const majSuppression = espion.lots[0].map((c) => c.maj);
    expect(espion.lots[0].every((c) => c.donnees === null)).toBe(true);
    expect(new Set(majSuppression).size).toBe(1);
    expect(majSuppression[0] > op.maj).toBe(true);
  });

  it("envoie par lots de 200 au plus sans jamais séparer une opération de son écriture", async () => {
    // Un changement isolé en tête : un découpage naïf tous les 200 couperait une paire.
    await tel.enregistrerParametres({ ...(await tel.parametres()), tauxTVA: 19 });
    for (let i = 0; i < 150; i++) await tel.ajouterOperation({ ...vente, libelle: `V${i}` });
    const espion = new ServeurEspion(serveur);
    expect((await synchroniser(tel, espion, 'off1')).envoyes).toBe(301);
    expect(espion.lots.length).toBeGreaterThan(1);
    for (const lot of espion.lots) {
      expect(lot.length).toBeLessThanOrEqual(200);
      const ops = lot.filter((c) => c.table === 'operations').map((c) => c.cle);
      const ecs = lot.filter((c) => c.table === 'ecritures').map((c) => (c.donnees as { operationId: string }).operationId);
      expect(ecs.sort()).toEqual(ops.sort());
    }
    expect(await tel.fileSync()).toHaveLength(0);
  });

  it('les paramètres se propagent', async () => {
    await tel.enregistrerParametres({ ...(await tel.parametres()), tauxTVA: 10 });
    await sync(tel);
    await sync(ordi);
    expect((await ordi.parametres()).tauxTVA).toBe(10);
    expect((await ordi.parametres()).maj).toBe((await tel.parametres()).maj);
  });

  it("la clôture se propage puis bloque les saisies de l'autre appareil", async () => {
    const op = await ordi.ajouterOperation({ ...vente, date: '2026-01-15' });
    await sync(ordi);
    await sync(tel);
    await tel.cloturerPeriode('2026-01-31');
    await sync(tel);
    await sync(ordi);
    expect(await ordi.dateCloture()).toBe('2026-01-31');
    await expect(ordi.modifierOperation({ ...op, libelle: 'Trop tard' })).rejects.toBeInstanceOf(ErreurSaisie);
    await expect(ordi.ajouterOperation({ ...vente, date: '2026-01-20' })).rejects.toThrow(/période clôturée/);
  });

  it("une meta locale (correspondance:x) ne quitte jamais l'appareil ; le serveur ne peut pas en imposer", async () => {
    await tel.ecrireMeta('correspondance:x', { a: 1 });
    await tel.toutMettreEnFile();
    await sync(tel);
    expect((await tout()).some((c) => c.table === 'meta' && c.cle !== 'dateCloture')).toBe(false);
    const idOrdi = await ordi.appareilId();
    await serveur.envoyer('off1', [
      { table: 'meta', cle: 'correspondance:x', maj: '900000000000000-0000-x', donnees: { cle: 'correspondance:x', valeur: 'pirate', maj: '900000000000000-0000-x' } },
      { table: 'meta', cle: 'appareilId', maj: '900000000000000-0000-x', donnees: { cle: 'appareilId', valeur: 'pirate', maj: '900000000000000-0000-x' } },
      { table: 'meta', cle: 'curseurSync', maj: '900000000000000-0000-x', donnees: { cle: 'curseurSync', valeur: 0, maj: '900000000000000-0000-x' } },
    ]);
    await sync(ordi);
    expect(await ordi.lireMeta('correspondance:x')).toBeUndefined();
    expect(await ordi.appareilId()).toBe(idOrdi);
    expect(await ordi.lireMeta('curseurSync')).not.toBe(0);
  });
});

describe('refus du serveur', () => {
  it("vente du 15/03 saisie hors ligne, clôture au 31/03 entre-temps : retirée, refus listé, le reste passe", async () => {
    // tel = employé (hors ligne), ordi = comptable
    const mars = await tel.ajouterOperation({ ...vente, date: '2026-03-15', libelle: 'Vente du 15/03' });
    const avril = await tel.ajouterOperation({ ...vente, date: '2026-04-05', libelle: 'Vente du 05/04' });
    await ordi.cloturerPeriode('2026-03-31');
    await sync(ordi);

    expect(await sync(tel)).toEqual({ envoyes: 2, recus: 1, refuses: 2 });
    expect((await tel.operations()).map((o) => o.id)).toEqual([avril.id]);
    expect((await tel.ecritures()).map((e) => e.operationId)).toEqual([avril.id]);
    expect(await tel.dateCloture()).toBe('2026-03-31');
    expect(await tel.fileSync()).toHaveLength(0);
    expect(await tel.refusSync()).toEqual([
      { table: 'operations', cle: mars.id, motif: 'periode_cloturee', libelle: 'Vente du 15/03', date: expect.any(String) },
    ]);

    await sync(ordi);
    expect((await ordi.operations()).map((o) => o.id)).toEqual([avril.id]);
    // Les synchronisations suivantes fonctionnent ; le refus reste listé jusqu'à « J'ai compris ».
    await tel.ajouterOperation({ ...vente, date: '2026-04-06' });
    expect(await sync(tel)).toEqual({ envoyes: 2, recus: 0, refuses: 0 });
    expect(await tel.refusSync()).toHaveLength(1);
    await tel.effacerRefus();
    expect(await tel.refusSync()).toEqual([]);
  });

  it("une modification refusée est remplacée par la version du serveur, opération et écriture ensemble", async () => {
    const op = await tel.ajouterOperation({ ...vente, date: '2026-04-05' });
    await sync(tel);
    const [ecServeur] = await tel.ecritures();
    await tel.modifierOperation({ ...op, libelle: 'Refusée', montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }] });
    serveur.refuser([{ table: 'operations', cle: op.id }], 'role_insuffisant');
    expect((await sync(tel)).refuses).toBe(2);
    expect((await tel.operations())[0]).toEqual(op);
    expect(await tel.ecritures()).toEqual([ecServeur]);
    expect((await tel.refusSync()).map((r) => r.motif)).toEqual(['role_insuffisant']);
  });

  it("si la lecture des versions du serveur échoue, la file reste et la reprise termine", async () => {
    await ordi.cloturerPeriode('2026-03-31');
    await sync(ordi);
    await tel.ajouterOperation({ ...vente, date: '2026-03-15' });
    await expect(synchroniser(tel, new ServeurEspion(serveur, { echecLire: true }), 'off1')).rejects.toBeInstanceOf(ErreurReseau);
    expect(await tel.fileSync()).toHaveLength(2);
    expect(await tel.operations()).toHaveLength(1);
    expect((await sync(tel)).refuses).toBe(2);
    expect(await tel.operations()).toHaveLength(0);
    expect(await tel.refusSync()).toHaveLength(1);
  });

  it("deux clôtures hors ligne (31/03 et 30/04) : les deux appareils finissent au 30/04, quel que soit l'ordre", async () => {
    for (const tardiveEnDernier of [true, false]) {
      for (const tardiveSyncPremier of [true, false]) {
        serveur = new ServeurMemoire();
        const a = await Depot.ouvrir(nouveau());
        const b = await Depot.ouvrir(nouveau());
        // L'appareil qui clôture en dernier a le plus grand maj.
        const [premier, second] = tardiveEnDernier ? [a, b] : [b, a];
        await premier.cloturerPeriode(tardiveEnDernier ? '2026-03-31' : '2026-04-30');
        await second.cloturerPeriode(tardiveEnDernier ? '2026-04-30' : '2026-03-31');
        const tardive = tardiveEnDernier ? second : premier;
        const autre = tardive === a ? b : a;
        const ordre = tardiveSyncPremier ? [tardive, autre] : [autre, tardive];
        for (const d of [...ordre, ...ordre]) await sync(d);
        for (const d of [a, b]) {
          expect(await d.dateCloture()).toBe('2026-04-30');
          expect(await d.fileSync()).toHaveLength(0);
        }
        const [stocke] = await serveur.lire('off1', [{ table: 'meta', cle: 'dateCloture' }]);
        expect((stocke.donnees as { valeur: string }).valeur).toBe('2026-04-30');
      }
    }
  });

  it("bilans d'ouverture saisis hors ligne sur deux appareils : une seule écriture AN, la plus récente", async () => {
    await tel.enregistrerOuverture([{ compte: '521', montant: 1000, sens: 'debit' }], '2026-01-01');
    await ordi.enregistrerOuverture([{ compte: '571', montant: 500, sens: 'debit' }], '2026-01-01'); // plus tard
    await sync(tel);
    await sync(ordi);
    await sync(tel);
    for (const d of [tel, ordi]) {
      const an = (await d.ecritures()).filter((e) => e.journal === 'AN');
      expect(an).toHaveLength(1);
      expect(an[0].lignes[0].compte).toBe('571');
    }
  });
});

describe("rejoindre une officine", () => {
  it("l'appareil qui rejoint prend les réglages du propriétaire, même modifiés localement plus tard", async () => {
    await tel.enregistrerParametres({ ...(await tel.parametres()), tauxTVA: 19 });
    await tel.toutMettreEnFile();
    await sync(tel);
    await ordi.enregistrerParametres({ ...(await ordi.parametres()), tauxTVA: 10 });
    await ordi.enregistrerCompte({ numero: '6011', libelle: 'Compte local', classe: 6 });
    await ordi.cloturerPeriode('2026-01-31');
    await ordi.preparerAdhesion();
    expect(await ordi.fileSync()).toHaveLength(0);
    expect(await ordi.dateCloture()).toBeNull();
    await sync(ordi);
    expect((await ordi.parametres()).tauxTVA).toBe(19);
    expect((await ordi.comptes()).some((c) => c.numero === '6011')).toBe(false);
    expect(await sync(ordi)).toEqual({ envoyes: 0, recus: 0, refuses: 0 });
    expect((await serveur.lire('off1', [{ table: 'parametres', cle: 'courant' }]))[0].donnees).toMatchObject({ tauxTVA: 19 });
  });

  it("les réglages par défaut jamais modifiés du propriétaire l'emportent sur ceux de l'appareil qui rejoint", async () => {
    // Propriétaire installé une autre année : son exercice par défaut diffère, toujours au maj « défaut ».
    const tout = await tel.exporterTout();
    const proprietaire = await Depot.ouvrir(nouveau());
    await proprietaire.importerTout({
      ...tout,
      parametres: tout.parametres.map((p) => ({ ...p, exercice: { debut: '2025-01-01', fin: '2025-12-31' }, maj: MAJ_DEFAUT })),
    });
    await proprietaire.toutMettreEnFile();
    expect((await proprietaire.parametres()).maj).not.toBe(MAJ_DEFAUT);
    expect((await proprietaire.comptes()).some((c) => c.maj === MAJ_DEFAUT)).toBe(false);
    await sync(proprietaire);
    await ordi.preparerAdhesion();
    await sync(ordi);
    expect((await ordi.parametres()).exercice.debut).toBe('2025-01-01');
    expect((await ordi.parametres()).maj).toBe((await proprietaire.parametres()).maj);
  });
});

describe('Depot.appliquerDistants', () => {
  it("écrit sans mettre en file, ignore une version locale plus récente même en attente d'envoi", async () => {
    const op = await tel.ajouterOperation(vente);
    const [ec] = await tel.ecritures();
    const ancien = '000000000000001-0000-x';
    await tel.appliquerDistants([
      { table: 'operations', cle: op.id, maj: ancien, donnees: { ...op, libelle: 'Ancienne', maj: ancien } },
      { table: 'ecritures', cle: ec.id, maj: ancien, donnees: null },
    ]);
    expect((await tel.operations())[0].libelle).toBe('Ventes du jour');
    expect(await tel.ecritures()).toHaveLength(1);
    expect(await tel.fileSync()).toHaveLength(2);

    const futur = '900000000000000-0000-x';
    await tel.appliquerDistants([
      { table: 'operations', cle: op.id, maj: futur, donnees: { ...op, libelle: 'Distante', maj: futur } },
      { table: 'ecritures', cle: ec.id, maj: futur, donnees: { ...ec, libelle: 'Distante', maj: futur } },
    ]);
    expect((await tel.operations())[0]).toMatchObject({ libelle: 'Distante', maj: futur });
    expect((await tel.ecritures())[0]).toMatchObject({ libelle: 'Distante', maj: futur });
    expect(await tel.fileSync()).toHaveLength(2); // rien de plus en file
  });

  it("observe les maj reçus : la saisie suivante est plus récente qu'une version venue d'un appareil en avance", async () => {
    const op = await tel.ajouterOperation(vente);
    const futur = '900000000000000-0000-x';
    await tel.appliquerDistants([{ table: 'operations', cle: op.id, maj: futur, donnees: { ...op, maj: futur } }]);
    await tel.modifierOperation({ ...op, libelle: 'Après' });
    expect((await tel.operations())[0].maj > futur).toBe(true);
  });

  it("ne fait jamais reculer ni disparaître la clôture locale", async () => {
    await tel.cloturerPeriode('2026-04-30');
    const futur = '900000000000000-0000-x';
    await tel.appliquerDistants([
      { table: 'meta', cle: 'dateCloture', maj: futur, donnees: { cle: 'dateCloture', valeur: '2026-03-31', maj: futur } },
    ]);
    expect(await tel.dateCloture()).toBe('2026-04-30');
    await tel.appliquerDistants([{ table: 'meta', cle: 'dateCloture', maj: futur, donnees: null }]);
    expect(await tel.dateCloture()).toBe('2026-04-30');
    const ancien = '000000000000001-0000-x';
    await tel.appliquerDistants([
      { table: 'meta', cle: 'dateCloture', maj: ancien, donnees: { cle: 'dateCloture', valeur: '2026-05-31', maj: ancien } },
    ]);
    expect(await tel.dateCloture()).toBe('2026-05-31');
  });

  it("ignore le verrou de période (déjà appliqué par le serveur)", async () => {
    await tel.cloturerPeriode('2026-12-30');
    const id = crypto.randomUUID();
    const maj = '900000000000000-0000-x';
    await tel.appliquerDistants([{ table: 'operations', cle: id, maj, donnees: { ...vente, id, maj } }]);
    expect((await tel.operations()).map((o) => o.id)).toEqual([id]);
  });

  it("une opération et son écriture sont ignorées ensemble quand l'opération locale est plus récente", async () => {
    // Base migrée : l'opération et son écriture ont des maj différents (écriture plus ancienne).
    const source = await Depot.ouvrir(nouveau());
    const op = await source.ajouterOperation(vente);
    const [ec] = await source.ecritures();
    const donnees = await source.exporterTout();
    const majEc = '000000000000010-0000-m';
    const majOp = '000000000000030-0000-m';
    const d = await Depot.ouvrir(nouveau());
    await d.importerTout({
      ...donnees,
      operations: [{ ...op, maj: majOp }],
      ecritures: [{ ...ec, maj: majEc }],
    });
    const entre = '000000000000020-0000-x';
    await d.appliquerDistants([
      { table: 'operations', cle: op.id, maj: entre, donnees: { ...op, libelle: 'Distante', maj: entre } },
      { table: 'ecritures', cle: ec.id, maj: entre, donnees: { ...ec, libelle: 'Distante', maj: entre } },
    ]);
    expect((await d.operations())[0].libelle).toBe('Ventes du jour');
    expect((await d.ecritures())[0]).toMatchObject({ libelle: 'Ventes du jour', maj: majEc });
    // Seule, l'écriture suit sa propre règle de maj.
    await d.appliquerDistants([
      { table: 'ecritures', cle: ec.id, maj: entre, donnees: { ...ec, libelle: 'Seule', maj: entre } },
    ]);
    expect((await d.ecritures())[0].libelle).toBe('Seule');
  });

  it('applique une suppression distante et la clé reçue fait foi', async () => {
    const op = await tel.ajouterOperation(vente);
    const [ec] = await tel.ecritures();
    const futur = '900000000000000-0000-x';
    await tel.appliquerDistants([
      { table: 'operations', cle: op.id, maj: futur, donnees: null },
      { table: 'ecritures', cle: ec.id, maj: futur, donnees: null },
    ]);
    expect(await tel.operations()).toHaveLength(0);
    expect(await tel.ecritures()).toHaveLength(0);
    await tel.appliquerDistants([
      { table: 'comptes', cle: '6012', maj: futur, donnees: { numero: 'autre', libelle: 'Test', classe: 6, maj: futur } },
    ]);
    expect((await tel.comptes()).find((c) => c.numero === '6012')?.libelle).toBe('Test');
    expect((await tel.comptes()).some((c) => c.numero === 'autre')).toBe(false);
  });
});
