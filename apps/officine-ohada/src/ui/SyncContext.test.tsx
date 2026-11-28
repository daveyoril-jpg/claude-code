import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { DepotProvider } from './DepotContext';
import { SyncProvider, useSync, type ValeurSync } from './SyncContext';
import { Depot } from '../data/depot';
import { ServeurMemoire } from '../sync/serveur-memoire';
import type { Changement } from '../sync/serveur';
import { synchroniser } from '../sync/synchroniser';
import type { Role, Session } from '../sync/session';

let compteur = 0;
const nomUnique = () => `test-sync-${Date.now()}-${compteur++}`;
const OFFICINE = 'off-1';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

const sessionAvec = (role: Role): Session => ({
  utilisateur: { id: 'u1', email: 'titulaire@exemple.ga' },
  officines: [{ id: OFFICINE, nom: 'Pharmacie du Centre', role }],
});

async function monter(role: Role, serveur = new ServeurMemoire()) {
  const nom = nomUnique();
  const depot = await Depot.ouvrir(nom);
  await depot.ecrireMeta('officineId', OFFICINE);
  render(
    <DepotProvider nom={nom}>
      <SyncProvider serveur={serveur} session={sessionAvec(role)} antiRebondMs={300} intervalleMs={600000}>
        <App />
      </SyncProvider>
    </DepotProvider>,
  );
  return { depot, serveur };
}

async function saisirVente(montant: string) {
  const u = userEvent.setup();
  window.location.hash = '#/saisir';
  await u.click(await screen.findByRole('button', { name: 'Ventes du jour' }));
  await u.type(await screen.findByLabelText('Montant total (FCFA)'), montant);
  await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
  await screen.findByText('Opération enregistrée');
}

describe('synchronisation automatique', () => {
  it('une saisie passe « En attente (2) » puis « Synchronisé » et arrive sur le serveur', async () => {
    const { serveur } = await monter('proprietaire');
    expect(await screen.findByText('Synchronisé')).toBeTruthy();
    await saisirVente('5000');
    expect(await screen.findByText('En attente (2)')).toBeTruthy();
    expect(await screen.findByText('Synchronisé', {}, { timeout: 3000 })).toBeTruthy();
    const { changements } = await serveur.recevoir(OFFICINE, null, 100);
    expect(changements.map((c) => c.table).sort()).toEqual(['ecritures', 'operations']);
  });

  it('passe « Hors ligne » quand le réseau est coupé puis revient à « Synchronisé » à l\'événement online', async () => {
    const { serveur } = await monter('proprietaire');
    await screen.findByText('Synchronisé');
    serveur.couper(true);
    await saisirVente('7000');
    expect(await screen.findByText('Hors ligne', {}, { timeout: 3000 })).toBeTruthy();
    serveur.couper(false);
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Synchronisé', {}, { timeout: 3000 })).toBeTruthy();
    expect((await serveur.recevoir(OFFICINE, null, 100)).changements).toHaveLength(2);
  });

  it('affiche les changements reçus d\'un autre appareil', async () => {
    const serveur = new ServeurMemoire();
    // Un autre appareil de l'officine envoie une opération.
    const autre = await Depot.ouvrir(nomUnique());
    await autre.ajouterOperation({
      date: '2026-11-02', type: 'depense', categorieId: 'depense_loyer', libelle: 'Loyer de novembre',
      montantTTC: 150000, repartition: [{ modeId: 'especes', montant: 150000 }], source: 'saisie',
    });
    await monter('proprietaire', serveur);
    await synchroniser(autre, serveur, OFFICINE);
    window.location.hash = '#/operations';
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByText('Loyer de novembre', {}, { timeout: 3000 })).toBeTruthy();
  });
});

describe('rôle saisie', () => {
  it('masque Comptabilité et réserve Paramètres, Ouverture et Comptabilité', async () => {
    await monter('saisie');
    await screen.findByText('Synchronisé');
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).queryByRole('link', { name: 'Comptabilité' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Saisir' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: 'Compte et synchronisation' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Paramètres' })).toBeNull();
    expect(screen.queryByRole('link', { name: "Soldes d'ouverture" })).toBeNull();
    for (const chemin of ['#/parametres', '#/ouverture', '#/comptabilite']) {
      window.location.hash = chemin;
      expect(await screen.findByText('Accès réservé au propriétaire et au comptable')).toBeTruthy();
    }
  });

  it('laisse tout accessible au comptable', async () => {
    await monter('comptable');
    await screen.findByText('Synchronisé');
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).getByRole('link', { name: 'Comptabilité' })).toBeTruthy();
    window.location.hash = '#/parametres';
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Paramètres'));
    expect(screen.queryByText('Accès réservé au propriétaire et au comptable')).toBeNull();
  });
});

/** Compte les passages de synchronisation (un `recevoir` vide clôt chaque passage) ; peut retenir le premier. */
class ServeurCompteur extends ServeurMemoire {
  passages = 0;
  private liberer: (() => void) | null = null;
  private retenue: Promise<void> | null = null;
  retenir() { this.retenue = new Promise((r) => { this.liberer = r; }); }
  relacher() { this.liberer?.(); this.retenue = null; }
  async recevoir(officineId: string, curseur: number | null, limite: number): Promise<{ changements: Changement[]; curseur: number | null }> {
    if (this.retenue) await this.retenue;
    const r = await super.recevoir(officineId, curseur, limite);
    if (r.changements.length === 0) this.passages += 1;
    return r;
  }
}

describe('ordonnancement des synchronisations', () => {
  let valeur: ValeurSync | null = null;
  function Sonde() { valeur = useSync(); return null; }

  async function monterSonde(serveur: ServeurMemoire) {
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    await depot.ecrireMeta('officineId', OFFICINE);
    render(
      <DepotProvider nom={nom}>
        <SyncProvider serveur={serveur} session={sessionAvec('proprietaire')} antiRebondMs={10} intervalleMs={600000}>
          <Sonde />
        </SyncProvider>
      </DepotProvider>,
    );
    return depot;
  }
  const attendre = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('une demande pendant un passage en relance exactement un après lui', async () => {
    const serveur = new ServeurCompteur();
    serveur.retenir();
    await monterSonde(serveur);
    await waitFor(() => expect(valeur?.etat).toBeDefined());
    // Le passage de démarrage est retenu : trois demandes pendant ce temps.
    const demandes = [valeur!.synchroniserMaintenant(), valeur!.synchroniserMaintenant(), valeur!.synchroniserMaintenant()];
    serveur.relacher();
    await Promise.all(demandes);
    await attendre(100);
    expect(serveur.passages).toBe(2);
  });

  it('des changements reçus ne déclenchent pas d\'autre synchronisation', async () => {
    const serveur = new ServeurCompteur();
    const autre = await Depot.ouvrir(nomUnique());
    await autre.ajouterOperation({
      date: '2026-11-02', type: 'depense', categorieId: 'depense_loyer', libelle: 'Loyer',
      montantTTC: 150000, repartition: [{ modeId: 'especes', montant: 150000 }], source: 'saisie',
    });
    await synchroniser(autre, serveur, OFFICINE);
    serveur.passages = 0;
    const depot = await monterSonde(serveur);
    await waitFor(async () => expect(await depot.operations()).toHaveLength(1));
    await waitFor(() => expect(valeur?.etat).toBe('synchronise'));
    await attendre(150);
    expect(serveur.passages).toBe(1);
  });
});

