import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { Compte } from './Compte';
import { DepotProvider } from './DepotContext';
import { SyncProvider } from './SyncContext';
import { Depot } from '../data/depot';
import { ServeurMemoire } from '../sync/serveur-memoire';
import { synchroniser } from '../sync/synchroniser';
import type { ClientSupabase } from '../sync/serveur-supabase';
import type { Session } from '../sync/session';

let compteur = 0;
const nomUnique = () => `test-compte-${Date.now()}-${compteur++}`;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.location.hash = '';
});

type Reponse = { data: unknown; error: { message: string } | null };

/** Faux client Supabase : un utilisateur connecté, les tables et RPC données. */
function clientFactice(opts: {
  rpc?: Record<string, unknown>;
  rpcErreur?: Record<string, string>;
  tables?: Record<string, unknown[]>;
} = {}) {
  const rpc: [string, Record<string, unknown>][] = [];
  const client: ClientSupabase = {
    rpc: async (nom, args) => {
      rpc.push([nom, args]);
      const erreur = opts.rpcErreur?.[nom];
      return erreur ? { data: null, error: { message: erreur } } : { data: opts.rpc?.[nom] ?? null, error: null };
    },
    from: (table) => ({
      select: () => {
        const q: any = {
          eq: () => q, in: () => q, gt: () => q, order: () => q, limit: () => q,
          then: (ok: (r: Reponse) => unknown, ko: (e: unknown) => unknown) =>
            Promise.resolve({ data: opts.tables?.[table] ?? [], error: null }).then(ok, ko),
        };
        return q;
      },
    }),
    auth: {
      signInWithPassword: async () => ({ data: null, error: null }),
      signUp: async () => ({ data: null, error: null }),
      signOut: async () => ({ error: null }),
      getUser: async () => ({ data: { user: { id: 'u1', email: 'titulaire@exemple.ga' } }, error: null }),
    },
  };
  return { client, rpc };
}

const SANS_OFFICINE: Session = { utilisateur: { id: 'u1', email: 'titulaire@exemple.ga' }, officines: [] };

async function depotAvecOperation(nom: string) {
  const depot = await Depot.ouvrir(nom);
  await depot.ajouterOperation({
    date: '2026-11-03', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
    montantTTC: 20000, repartition: [{ modeId: 'especes', montant: 20000 }], source: 'saisie',
  });
  return depot;
}

describe('écran Compte', () => {
  it('sans configuration en ligne : aucun indicateur et le message local', async () => {
    window.location.hash = '#/compte';
    render(<DepotProvider nom={nomUnique()}><SyncProvider><App /></SyncProvider></DepotProvider>);
    expect(await screen.findByText('Les données restent sur cet appareil.')).toBeTruthy();
    for (const t of ['Synchronisé', 'Hors ligne', 'Erreur de synchronisation']) expect(screen.queryByText(t)).toBeNull();
    expect(screen.queryByText(/En attente/)).toBeNull();
  });

  it('est accessible depuis l\'accueil et les paramètres', async () => {
    render(<DepotProvider nom={nomUnique()}><SyncProvider><App /></SyncProvider></DepotProvider>);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('link', { name: 'Compte et synchronisation' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Compte'));
    window.location.hash = '#/parametres';
    expect(await screen.findByRole('link', { name: 'Compte et synchronisation' })).toBeTruthy();
  });

  it('refuse de rejoindre une officine quand l\'appareil contient des opérations', async () => {
    const nom = nomUnique();
    const depot = await depotAvecOperation(nom);
    const { client, rpc } = clientFactice();
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={new ServeurMemoire()} client={client} session={SANS_OFFICINE}><Compte /></SyncProvider>
      </DepotProvider>,
    );
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("Code d'invitation"), 'ABCD2345');
    await u.click(screen.getByRole('button', { name: 'Rejoindre avec un code' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Cet appareil contient déjà des données. Rejoignez l\'officine depuis un appareil vide ou après une sauvegarde.',
    );
    expect(rpc).toHaveLength(0);
    expect(await depot.lireMeta('officineId')).toBeUndefined();
  });

  it('rejoint une officine depuis un appareil vide et en reçoit les données', async () => {
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    const serveur = new ServeurMemoire();
    const proprietaire = await depotAvecOperation(nomUnique());
    await proprietaire.toutMettreEnFile();

    await synchroniser(proprietaire, serveur, 'off-2');
    const { client, rpc } = clientFactice({
      rpc: { rejoindre_officine: 'off-2' },
      tables: { membres: [{ officine_id: 'off-2', role: 'saisie' }], officines: [{ id: 'off-2', nom: 'Pharmacie du Port' }] },
    });
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={serveur} client={client} session={SANS_OFFICINE}><Compte /></SyncProvider>
      </DepotProvider>,
    );
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("Code d'invitation"), 'ABCD2345');
    await u.click(screen.getByRole('button', { name: 'Rejoindre avec un code' }));
    expect(await screen.findByText(/Pharmacie du Port/)).toBeTruthy();
    expect(rpc).toEqual([['rejoindre_officine', { code: 'ABCD2345' }]]);
    expect(await depot.lireMeta('officineId')).toBe('off-2');
    await waitFor(async () => expect(await depot.operations()).toHaveLength(1));
  });

  it('crée l\'officine en ligne : tout le contenu local part au premier envoi, puis le propriétaire invite', async () => {
    const nom = nomUnique();
    const depot = await depotAvecOperation(nom);
    const serveur = new ServeurMemoire();
    const { client, rpc } = clientFactice({
      rpc: { creer_officine: 'off-9', creer_invitation: 'K7M2P9QX' },
      tables: {
        membres: [{ officine_id: 'off-9', role: 'proprietaire', user_id: 'u1' }],
        officines: [{ id: 'off-9', nom: 'Pharmacie Test' }],
      },
    });
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={serveur} client={client} session={SANS_OFFICINE}><Compte /></SyncProvider>
      </DepotProvider>,
    );
    const u = userEvent.setup();
    const champNom = await screen.findByLabelText("Nom de l'officine");
    expect((champNom as HTMLInputElement).value).not.toBe('');
    await u.clear(champNom);
    await u.type(champNom, 'Pharmacie Test');
    await u.click(screen.getByRole('button', { name: 'Créer mon officine en ligne' }));
    expect(await screen.findByText(/Pharmacie Test/)).toBeTruthy();
    expect(rpc[0]).toEqual(['creer_officine', { nom: 'Pharmacie Test' }]);
    expect(await depot.lireMeta('officineId')).toBe('off-9');
    await waitFor(async () => {
      const tables = (await serveur.recevoir('off-9', null, 1000)).changements.map((c) => c.table);
      expect(tables).toEqual(expect.arrayContaining(['parametres', 'comptes', 'categories', 'operations', 'ecritures']));
    });
    expect(await screen.findByText('Propriétaire (vous)')).toBeTruthy();
    await u.selectOptions(screen.getByLabelText("Rôle de l'invité"), 'saisie');
    await u.click(screen.getByRole('button', { name: "Générer un code d'invitation" }));
    expect(await screen.findByText('K7M2P9QX')).toBeTruthy();
    expect(rpc[1]).toEqual(['creer_invitation', { officine: 'off-9', role: 'saisie' }]);
  });

  it('rejoindre remet les réglages locaux par défaut : ceux de l\'officine l\'emportent', async () => {
    const serveur = new ServeurMemoire();
    const proprietaire = await Depot.ouvrir(nomUnique());
    await proprietaire.enregistrerParametres({ ...(await proprietaire.parametres()), tauxTVA: 19 });
    await proprietaire.toutMettreEnFile();
    await synchroniser(proprietaire, serveur, 'off-2');
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    await depot.enregistrerParametres({ ...(await depot.parametres()), tauxTVA: 10 }); // plus récent
    const { client } = clientFactice({
      rpc: { rejoindre_officine: 'off-2' },
      tables: { membres: [{ officine_id: 'off-2', role: 'comptable' }], officines: [{ id: 'off-2', nom: 'Pharmacie du Port' }] },
    });
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={serveur} client={client} session={SANS_OFFICINE}><Compte /></SyncProvider>
      </DepotProvider>,
    );
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("Code d'invitation"), 'ABCD2345');
    await u.click(screen.getByRole('button', { name: 'Rejoindre avec un code' }));
    expect(await screen.findByText(/Pharmacie du Port/)).toBeTruthy();
    await waitFor(async () => expect((await depot.parametres()).tauxTVA).toBe(19));
    expect(await depot.fileSync()).toHaveLength(0);
    expect((await serveur.lire('off-2', [{ table: 'parametres', cle: 'courant' }]))[0].donnees).toMatchObject({ tauxTVA: 19 });
  });

  it('un code refusé laisse la file d\'envoi intacte', async () => {
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    await depot.enregistrerParametres({ ...(await depot.parametres()), tauxTVA: 10 });
    const { client } = clientFactice({ rpcErreur: { rejoindre_officine: 'invitation_invalide' } });
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={new ServeurMemoire()} client={client} session={SANS_OFFICINE}><Compte /></SyncProvider>
      </DepotProvider>,
    );
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText("Code d'invitation"), 'ZZZZ2345');
    await u.click(screen.getByRole('button', { name: 'Rejoindre avec un code' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Code invalide ou expiré');
    expect(await depot.fileSync()).toHaveLength(1);
    expect(await depot.lireMeta('officineId')).toBeUndefined();
  });
});

describe('appareil rattaché à une officine sans rôle connu en session', () => {
  const OFF = 'off-1';
  const SAISIE: Session = {
    utilisateur: { id: 'u1', email: 'vendeur@exemple.ga' },
    officines: [{ id: OFF, nom: 'Pharmacie du Centre', role: 'saisie' }],
  };

  async function monterApp(nom: string, session: Session, client?: ClientSupabase, serveur = new ServeurMemoire()) {
    window.location.hash = '#/compte';
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={serveur} client={client} session={session} intervalleMs={600000}>
          <App />
        </SyncProvider>
      </DepotProvider>,
    );
  }

  it('un vendeur déconnecté garde les restrictions du rôle saisie', async () => {
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    await depot.ecrireMeta('officineId', OFF);
    const { client } = clientFactice();
    await monterApp(nom, SAISIE, client);
    await waitFor(async () => expect(await depot.lireMeta('roleOfficine')).toBe('saisie'));
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Se déconnecter' }));
    await screen.findByRole('button', { name: 'Se connecter' });
    window.location.hash = '#/parametres';
    expect(await screen.findByText('Accès réservé au propriétaire et au comptable')).toBeTruthy();
  });

  it('une session non membre est restreinte et peut détacher l\'appareil', async () => {
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    await depot.ecrireMeta('officineId', OFF);
    await monterApp(nom, SANS_OFFICINE);
    expect(await screen.findByRole('button', { name: "Détacher cet appareil de l'officine" })).toBeTruthy();
    window.location.hash = '#/comptabilite';
    expect(await screen.findByText('Accès réservé au propriétaire et au comptable')).toBeTruthy();
  });

  it('refuse de détacher tant que des modifications ne sont pas envoyées', async () => {
    const nom = nomUnique();
    const depot = await depotAvecOperation(nom);
    await depot.ecrireMeta('officineId', OFF);
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
    // Le serveur n'accepte rien de ce compte (ici : injoignable) : la file reste pleine.
    const serveur = new ServeurMemoire();
    serveur.couper(true);
    await monterApp(nom, SANS_OFFICINE, undefined, serveur);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: "Détacher cet appareil de l'officine" }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Des modifications ne sont pas encore envoyées. Reconnectez-vous et synchronisez d\'abord.',
    );
    expect(confirmer).not.toHaveBeenCalled();
    expect(await depot.operations()).toHaveLength(1);
    expect(await depot.lireMeta('officineId')).toBe(OFF);
  });

  it('détache l\'appareil : données retirées, mode local, tous les écrans accessibles', async () => {
    const nom = nomUnique();
    const depot = await depotAvecOperation(nom);
    await depot.ecrireMeta('officineId', OFF);
    await depot.ecrireMeta('roleOfficine', 'saisie');
    await depot.retirerDeFile((await depot.fileSync()).map((e) => e.n!));
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await monterApp(nom, SANS_OFFICINE);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: "Détacher cet appareil de l'officine" }));
    expect(confirmer).toHaveBeenCalledWith('Les données de l\'officine seront retirées de cet appareil. Elles restent en ligne. Continuer ?');
    expect(await screen.findByRole('button', { name: 'Créer mon officine en ligne' })).toBeTruthy();
    expect(await depot.estVide()).toBe(true);
    expect(await depot.lireMeta('officineId')).toBeUndefined();
    expect(await depot.lireMeta('roleOfficine')).toBeUndefined();
    expect(screen.queryByText(/Synchronisé|En attente|Hors ligne/)).toBeNull();
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).getByRole('link', { name: 'Comptabilité' })).toBeTruthy();
    window.location.hash = '#/parametres';
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Paramètres'));
    expect(screen.queryByText('Accès réservé au propriétaire et au comptable')).toBeNull();
  });
});

describe('modifications refusées par le serveur', () => {
  it("l'en-tête les signale, l'écran Compte les liste en français et « J'ai compris » les efface", async () => {
    const OFF = 'off-1';
    const serveur = new ServeurMemoire();
    const comptable = await Depot.ouvrir(nomUnique());
    await comptable.cloturerPeriode('2026-03-31');
    await synchroniser(comptable, serveur, OFF);
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    await depot.ecrireMeta('officineId', OFF);
    await depot.ajouterOperation({
      date: '2026-03-15', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Vente du 15 mars',
      montantTTC: 20000, repartition: [{ modeId: 'especes', montant: 20000 }], source: 'saisie',
    });
    const session: Session = {
      utilisateur: { id: 'u1', email: 'vendeur@exemple.ga' },
      officines: [{ id: OFF, nom: 'Pharmacie du Centre', role: 'saisie' }],
    };
    window.location.hash = '#/';
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={serveur} client={clientFactice().client} session={session} intervalleMs={600000}>
          <App />
        </SyncProvider>
      </DepotProvider>,
    );
    const lien = await screen.findByRole('link', { name: '1 modification refusée' }, { timeout: 3000 });
    expect(lien.getAttribute('href')).toBe('#/compte');
    expect(await depot.operations()).toHaveLength(0);
    const u = userEvent.setup();
    await u.click(lien);
    const liste = await screen.findByRole('list', { name: 'Modifications refusées' });
    expect(within(liste).getByRole('listitem').textContent).toBe('Opération « Vente du 15 mars » : période clôturée');
    await u.click(screen.getByRole('button', { name: "J'ai compris" }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Modifications refusées' })).toBeNull());
    expect(screen.queryByRole('link', { name: /refusée/ })).toBeNull();
    expect(await depot.refusSync()).toEqual([]);
  });
});
