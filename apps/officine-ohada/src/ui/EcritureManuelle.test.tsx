import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Comptabilite } from './Comptabilite';
import { Depot } from '../data/depot';

let role: 'proprietaire' | 'comptable' | 'saisie' | null = null;
vi.mock('./SyncContext', () => ({ useSync: () => ({ role }) }));

let compteur = 0;
async function monter() {
  const nom = `test-od-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  render(<DepotProvider nom={nom}><Comptabilite /></DepotProvider>);
  return depot;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); role = null; });

async function remplir(u: ReturnType<typeof userEvent.setup>, debit: string, credit: string) {
  await u.click(await screen.findByRole('tab', { name: 'Écriture manuelle' }));
  await u.type(screen.getByLabelText("Date de l'écriture"), '2026-05-10');
  await u.type(screen.getByLabelText('Libellé'), 'Régularisation loyer');
  await u.selectOptions(screen.getByLabelText('Compte ligne 1'), '6222');
  await u.selectOptions(screen.getByLabelText('Compte ligne 2'), '571');
  await u.type(screen.getByLabelText('Débit ligne 1'), debit);
  await u.type(screen.getByLabelText('Crédit ligne 2'), credit);
}

describe('onglet Écriture manuelle', () => {
  it("n'active le bouton que lorsque débit = crédit, puis enregistre et liste l'écriture", async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await remplir(u, '50000', '40000');
    const bouton = screen.getByRole('button', { name: "Enregistrer l'écriture" });
    expect((bouton as HTMLButtonElement).disabled).toBe(true);
    await u.clear(screen.getByLabelText('Crédit ligne 2'));
    await u.type(screen.getByLabelText('Crédit ligne 2'), '50000');
    expect((bouton as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('total-debit').textContent).toBe(screen.getByTestId('total-credit').textContent);

    await u.click(bouton);
    await waitFor(async () => expect(await depot.ecritures()).toHaveLength(1));
    expect(await screen.findByText(/Régularisation loyer/)).toBeTruthy();
  });

  it('supprime après confirmation', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await remplir(u, '50000', '50000');
    await u.click(screen.getByRole('button', { name: "Enregistrer l'écriture" }));
    await screen.findByText(/Régularisation loyer/);
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await u.click(screen.getByRole('button', { name: 'Supprimer' }));
    expect(confirmer).toHaveBeenCalled();
    await waitFor(async () => expect(await depot.ecritures()).toHaveLength(0));
  });

  it("masque l'onglet au rôle saisie", async () => {
    role = 'saisie';
    await monter();
    await screen.findByRole('tab', { name: 'Balance' });
    expect(screen.queryByRole('tab', { name: 'Écriture manuelle' })).toBeNull();
  });
});
