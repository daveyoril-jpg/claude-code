import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { DepotProvider } from './DepotContext';
import { Depot } from '../data/depot';
import { formaterMontant } from '../domain/montant';

let compteur = 0;
const nomUnique = () => `test-app-${Date.now()}-${compteur++}`;

afterEach(() => {
  cleanup();
  window.location.hash = '';
  delete (navigator as { storage?: unknown }).storage;
});

const AVIS_STOCKAGE = /Vos données sont gardées sur cet appareil\. Pensez à télécharger une sauvegarde régulièrement \(Paramètres → Sauvegarde\)\./;

function simulerStockage(persisted: boolean | 'erreur') {
  const storage = {
    persist: vi.fn(() => (persisted === 'erreur' ? Promise.reject(new Error('refus')) : Promise.resolve(persisted))),
    persisted: vi.fn(() => (persisted === 'erreur' ? Promise.reject(new Error('refus')) : Promise.resolve(persisted))),
  };
  Object.defineProperty(navigator, 'storage', { value: storage, configurable: true });
  return storage;
}

describe('coque de l\'application', () => {
  it('affiche les 5 entrées de navigation principales', async () => {
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    const nav = await screen.findByRole('navigation', { name: 'Navigation principale' });
    for (const libelle of ['Accueil', 'Saisir', 'Opérations', 'Importer', 'Comptabilité']) {
      expect(within(nav).getByRole('link', { name: libelle })).toBeTruthy();
    }
  });

  it('affiche les ventes du jour sur l\'accueil', async () => {
    const nom = nomUnique();
    const depot = await Depot.ouvrir(nom);
    const d = new Date();
    const aujourdhui = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await depot.ajouterOperation({
      date: aujourdhui, type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
      montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 200000 }], source: 'saisie',
    });
    render(<DepotProvider nom={nom}><App /></DepotProvider>);
    const carte = (await screen.findByText('Ventes du jour')).closest('section')!;
    expect(carte.querySelector('.montant')!.textContent).toBe(formaterMontant(200000));
    expect(carte.textContent).toMatch(/200\s000\sFCFA/);
  });

  it('demande un stockage persistant et avertit sur l\'accueil s\'il est refusé', async () => {
    const storage = simulerStockage(false);
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    expect(await screen.findByText(AVIS_STOCKAGE)).toBeTruthy();
    expect(storage.persist).toHaveBeenCalled();
  });

  it('n\'avertit pas quand le stockage est persistant, ni sans API de stockage', async () => {
    simulerStockage(true);
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    await screen.findByText('Ventes du jour');
    await waitFor(() => expect(navigator.storage.persisted).toHaveBeenCalled());
    expect(screen.queryByText(AVIS_STOCKAGE)).toBeNull();
    cleanup();

    simulerStockage('erreur');
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    expect(await screen.findByText('Ventes du jour')).toBeTruthy();
    expect(screen.queryByText(AVIS_STOCKAGE)).toBeNull();
    cleanup();

    delete (navigator as { storage?: unknown }).storage;
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    expect(await screen.findByText('Ventes du jour')).toBeTruthy();
    expect(screen.queryByText(AVIS_STOCKAGE)).toBeNull();
  });

  it('retombe sur l\'accueil pour une adresse inconnue', async () => {
    window.location.hash = '#/nimporte-quoi';
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    expect(await screen.findByText('Ventes du jour')).toBeTruthy();
  });
});
