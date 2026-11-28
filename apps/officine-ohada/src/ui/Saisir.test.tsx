import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Saisir } from './Saisir';
import { Depot } from '../data/depot';

let compteur = 0;
async function monter() {
  const nom = `test-saisir-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  render(<DepotProvider nom={nom}><Saisir /></DepotProvider>);
  return depot;
}

afterEach(cleanup);

describe('écran Saisir', () => {
  it('enregistre une vente du jour répartie entre espèces et Airtel', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Ventes du jour' }));
    await u.type(await screen.findByLabelText('Montant total (FCFA)'), '200 000');
    await u.clear(screen.getByLabelText('Airtel Money'));
    await u.type(screen.getByLabelText('Airtel Money'), '50 000');
    expect((screen.getByLabelText('Espèces') as HTMLInputElement).value).toBe('150000');
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(await screen.findByText('Opération enregistrée')).toBeTruthy();
    const ops = await depot.operations();
    expect(ops).toHaveLength(1);
    expect(ops[0].repartition).toEqual([{ modeId: 'especes', montant: 150000 }, { modeId: 'airtel', montant: 50000 }]);
    expect((screen.getByLabelText('Montant total (FCFA)') as HTMLInputElement).value).toBe('');
  });

  it('refuse une répartition qui ne correspond pas au total', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Ventes du jour' }));
    await u.type(await screen.findByLabelText('Montant total (FCFA)'), '200000');
    await u.type(screen.getByLabelText('Airtel Money'), '50000');
    await u.clear(screen.getByLabelText('Espèces'));
    await u.type(screen.getByLabelText('Espèces'), '100000');
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/ne correspond pas au total/);
    expect(await depot.operations()).toHaveLength(0);
  });

  it('exige le fournisseur pour un achat à crédit', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Achat' }));
    await u.type(await screen.findByLabelText('Montant total (FCFA)'), '80000');
    await u.click(screen.getByLabelText('À crédit'));
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/fournisseur/);
    expect(await depot.operations()).toHaveLength(0);
    await u.type(screen.getByLabelText(/Fournisseur/), 'Laborex');
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(async () => expect(await depot.operations()).toHaveLength(1));
    expect((await depot.operations())[0]).toMatchObject({ tiers: 'Laborex', repartition: [] });
  });

  it('demande le client pour une vente à crédit dans « Autre opération »', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Autre opération' }));
    await u.selectOptions(await screen.findByLabelText("Type d'opération"), 'vente_credit');
    await u.type(screen.getByLabelText('Montant total (FCFA)'), '30000');
    await u.type(screen.getByLabelText(/Client/), 'Mme Obiang');
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText('Opération enregistrée');
    expect((await depot.operations())[0]).toMatchObject({ type: 'vente_credit', tiers: 'Mme Obiang', repartition: [] });
  });
});
