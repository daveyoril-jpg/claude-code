import 'fake-indexeddb/auto';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { DepotProvider } from './DepotContext';
import { Depot } from '../data/depot';
import { formaterMontant } from '../domain/montant';

let compteur = 0;
const nomUnique = () => `test-app-${Date.now()}-${compteur++}`;

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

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

  it('retombe sur l\'accueil pour une adresse inconnue', async () => {
    window.location.hash = '#/nimporte-quoi';
    render(<DepotProvider nom={nomUnique()}><App /></DepotProvider>);
    expect(await screen.findByText('Ventes du jour')).toBeTruthy();
  });
});
