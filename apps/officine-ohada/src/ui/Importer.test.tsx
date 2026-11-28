import 'fake-indexeddb/auto';
import * as XLSX from 'xlsx';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Importer } from './Importer';
import { Depot } from '../data/depot';

let compteur = 0;
async function monter() {
  const nom = `test-importer-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  render(<DepotProvider nom={nom}><Importer /></DepotProvider>);
  return depot;
}

function classeur(rows: unknown[][]): File {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Feuille1');
  const buf: ArrayBuffer = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return new File([buf], 'ops.xlsx');
}

function fichier(): File {
  return classeur([
    ['Date', 'Désignation', 'Catégorie', 'Montant', 'Espèces', 'Airtel'],
    [46086, 'Ventes du jour', 'Ventes médicaments', '1 250 000', '1 000 000', '250 000'],
    ['06/03/2026', 'Achat grossiste', 'Achats médicaments', '1.250.000 FCFA', null, null],
    ['31/02/2026', 'Ligne fausse', 'Ventes médicaments', '1000', 1000, null],
    ['07/03/2026', 'Montant illisible', 'Ventes médicaments', 'abc', null, null],
  ]);
}

afterEach(cleanup);

describe('écran Importer', () => {
  it('prévisualise, importe, puis ignore les doublons au second import', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    const champ = await screen.findByLabelText('Fichier Excel ou CSV');
    await u.upload(champ, fichier());
    expect(await screen.findByText('2 opérations valides')).toBeTruthy();
    expect(screen.getByText('2 lignes en erreur (lignes 4, 5)')).toBeTruthy();

    await u.click(screen.getByRole('button', { name: 'Importer 2 opérations' }));
    expect(await screen.findByText('2 opérations importées')).toBeTruthy();
    expect(await depot.operations()).toHaveLength(2);
    expect(await depot.lireMeta('correspondance:Date|Désignation|Catégorie|Montant|Espèces|Airtel')).toMatchObject({ date: 0, montant: 3 });

    await u.upload(champ, fichier());
    expect(await screen.findByText('2 doublons ignorés')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Importer 0 opérations' }) as HTMLButtonElement).disabled).toBe(true));
    expect(await depot.operations()).toHaveLength(2);
  });

  it('propose une colonne par mode de paiement des paramètres', async () => {
    const nom = `test-importer-${Date.now()}-${compteur++}`;
    const depot = await Depot.ouvrir(nom);
    const p = await depot.parametres();
    await depot.enregistrerParametres({ ...p, modesPaiement: [...p.modesPaiement, { id: 'moov_money', libelle: 'Moov Money', compte: '5522' }] });
    render(<DepotProvider nom={nom}><Importer /></DepotProvider>);
    const u = userEvent.setup();
    await u.upload(await screen.findByLabelText('Fichier Excel ou CSV'), classeur([
      ['Date', 'Catégorie', 'Montant', 'Espèces', 'Moov Money'],
      ['05/03/2026', 'Vente de médicaments', 30000, 10000, 20000],
    ]));
    expect(await screen.findByText('1 opérations valides')).toBeTruthy();
    expect((screen.getByLabelText('Moov Money') as HTMLSelectElement).value).toBe('4');
    expect((screen.getByLabelText('Banque') as HTMLSelectElement).value).toBe('');
    await u.click(screen.getByRole('button', { name: 'Importer 1 opérations' }));
    expect(await screen.findByText('1 opérations importées')).toBeTruthy();
    expect((await depot.operations())[0].repartition).toEqual([{ modeId: 'especes', montant: 10000 }, { modeId: 'moov_money', montant: 20000 }]);
  });

  it('signale une ligne refusée à l\'écriture (période clôturée) et continue', async () => {
    const depot = await monter();
    await depot.cloturerPeriode('2026-03-05');
    const u = userEvent.setup();
    await u.upload(await screen.findByLabelText('Fichier Excel ou CSV'), fichier());
    await u.click(await screen.findByRole('button', { name: 'Importer 2 opérations' }));
    expect(await screen.findByText('1 opérations importées')).toBeTruthy();
    expect(screen.getByText(/Ligne 2 : Opération impossible/)).toBeTruthy();
    expect(await depot.operations()).toHaveLength(1);
  });
});
