import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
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
  window.location.hash = '';
});

type Reponse = { data: unknown; error: { message: string } | null };

/** Faux client Supabase : un utilisateur connecté, les tables et RPC données. */
function clientFactice(opts: { rpc?: Record<string, unknown>; tables?: Record<string, unknown[]> } = {}) {
  const rpc: [string, Record<string, unknown>][] = [];
  const client: ClientSupabase = {
    rpc: async (nom, args) => {
      rpc.push([nom, args]);
      return { data: opts.rpc?.[nom] ?? null, error: null };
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
});
