import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { DepotProvider } from './DepotContext';
import { Comptabilite } from './Comptabilite';
import { Ouverture } from './Ouverture';
import { Depot } from '../data/depot';

let compteur = 0;
async function monter(ecran: 'compta' | 'ouverture' = 'compta') {
  const nom = `test-compta-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  await depot.ajouterOperation({
    date: '2026-03-10', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
    montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }], source: 'saisie',
  });
  await depot.ajouterOperation({
    date: '2026-04-02', type: 'depense', categorieId: 'depense_loyer', libelle: 'Loyer',
    montantTTC: 50000, repartition: [{ modeId: 'especes', montant: 50000 }], source: 'saisie',
  });
  render(<DepotProvider nom={nom}>{ecran === 'compta' ? <Comptabilite /> : <Ouverture />}</DepotProvider>);
  return depot;
}

let blobs: Blob[] = [];
beforeEach(() => {
  blobs = [];
  URL.createObjectURL = vi.fn((b: Blob) => { blobs.push(b); return 'blob:test'; });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('écran Comptabilité', () => {
  it('affiche une balance équilibrée et exporte un fichier Excel', async () => {
    await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('tab', { name: 'Balance' }));
    const total = (await screen.findByText('Total')).closest('tr')!;
    const cellules = within(total).getAllByRole('cell').map((c) => c.textContent);
    expect(cellules[2]).toBe(cellules[3]);
    expect(cellules[2]).not.toBe('0 FCFA');
    expect(screen.queryByText(/n'est pas équilibrée/)).toBeNull();

    await u.click(screen.getByRole('button', { name: 'Exporter en Excel' }));
    expect(blobs).toHaveLength(1);
    const classeur = XLSX.read(await blobs[0].arrayBuffer());
    expect(classeur.SheetNames.length).toBeGreaterThan(0);
  });

  it('filtre le journal par période', async () => {
    await monter();
    const u = userEvent.setup();
    expect(await screen.findByText('Loyer')).toBeTruthy();
    await u.type(screen.getByLabelText('Du'), '2026-04-01');
    await waitFor(() => expect(screen.queryByText('Ventes')).toBeNull());
    expect(screen.getByText('Loyer')).toBeTruthy();
  });

  it('affiche le grand livre du compte choisi', async () => {
    await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('tab', { name: 'Grand livre' }));
    await u.selectOptions(await screen.findByLabelText('Compte'), '571');
    expect(await screen.findByText('Ventes')).toBeTruthy();
  });

  it('reporte le solde antérieur en tête du grand livre filtré', async () => {
    await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('tab', { name: 'Grand livre' }));
    await u.selectOptions(await screen.findByLabelText('Compte'), '571');
    await u.type(screen.getByLabelText('Du'), '2026-04-01');
    const report = (await screen.findByText('Report à nouveau')).closest('tr')!;
    expect(within(report).getAllByRole('cell').map((c) => c.textContent)[5]).toMatch(/^118\s000\sFCFA$/);
  });
});

describe('écran Ouverture', () => {
  it('enregistre le bilan et affiche l\'écart porté au compte de l\'exploitant', async () => {
    const depot = await monter('ouverture');
    const u = userEvent.setup();
    await u.selectOptions(await screen.findByLabelText('Compte 1'), '571');
    await u.type(screen.getByLabelText('Montant 1'), '300000');
    await u.click(screen.getByRole('button', { name: 'Enregistrer le bilan d\'ouverture' }));
    expect(await screen.findByText(/Écart porté au compte de l'exploitant : 300\s000\sFCFA/)).toBeTruthy();
    const an = (await depot.ecritures()).filter((e) => e.journal === 'AN');
    expect(an).toHaveLength(1);
  });
});
