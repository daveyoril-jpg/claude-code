import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Immobilisations } from './Immobilisations';
import { Depot } from '../data/depot';

vi.mock('./SyncContext', () => ({ useSync: () => ({ role: null }) }));

let compteur = 0;
async function monter() {
  const nom = `test-immo-ui-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  await depot.enregistrerParametres({ ...(await depot.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
  render(<DepotProvider nom={nom}><Immobilisations /></DepotProvider>);
  return depot;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

type U = ReturnType<typeof userEvent.setup>;
async function remplir(u: U) {
  await u.type(await screen.findByLabelText('Libellé'), 'Réfrigérateur');
  await u.type(screen.getByLabelText("Compte d'immobilisation"), '2441');
  await u.type(screen.getByLabelText("Date d'acquisition"), '2026-07-01');
  await u.type(screen.getByLabelText("Valeur d'origine (FCFA)"), '1200000');
  await u.type(screen.getByLabelText('Durée (années)'), '5');
}

describe('écran Immobilisations', () => {
  it('affiche une erreur si les données ne se lisent pas', async () => {
    vi.spyOn(Depot.prototype, 'immobilisations').mockRejectedValue(new Error('panne'));
    await monter();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Impossible de lire les données/);
  });

  it('ajoute un bien acquis cette année payé en espèces et liste dotation et valeur nette', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await remplir(u);
    expect((screen.getByLabelText("Compte d'amortissement") as HTMLInputElement).value).toBe('2844');
    await u.click(screen.getByLabelText('Acquis cette année'));
    await u.click(screen.getByLabelText('Espèces'));
    await u.click(screen.getByRole('button', { name: 'Enregistrer le bien' }));

    await waitFor(async () => expect(await depot.immobilisations()).toHaveLength(1));
    const acq = (await depot.ecritures()).find((e) => e.id.startsWith('acq-'))!;
    expect(acq.lignes).toEqual([
      { compte: '2441', debit: 1200000, credit: 0 }, { compte: '571', debit: 0, credit: 1200000 },
    ]);
    const ligne = (await screen.findByText('Réfrigérateur')).closest('tr')!;
    expect(ligne.textContent).toContain('01/07/2026');
    expect(ligne.textContent).toMatch(/120\s986/); // 184 jours sur 1 825
    expect(ligne.textContent).toMatch(/1\s079\s014/);
  });

  it('enregistre une acquisition à crédit au 481', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await remplir(u);
    await u.click(screen.getByLabelText('Acquis cette année'));
    await u.click(screen.getByLabelText('À crédit'));
    await u.click(screen.getByRole('button', { name: 'Enregistrer le bien' }));
    await waitFor(async () => {
      const acq = (await depot.ecritures()).find((e) => e.id.startsWith('acq-'));
      expect(acq?.lignes[1]).toEqual({ compte: '481', debit: 0, credit: 1200000 });
    });
  });

  it('modifie un bien existant', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await remplir(u);
    await u.click(screen.getByRole('button', { name: 'Enregistrer le bien' }));
    await screen.findByText('Réfrigérateur');
    await u.click(screen.getByRole('button', { name: 'Modifier Réfrigérateur' }));
    const duree = screen.getByLabelText('Durée (années)') as HTMLInputElement;
    expect(duree.value).toBe('5');
    await u.clear(duree);
    await u.type(duree, '10');
    await u.click(screen.getByRole('button', { name: 'Enregistrer le bien' }));
    await waitFor(async () => {
      const biens = await depot.immobilisations();
      expect(biens).toHaveLength(1);
      expect(biens[0].dureeAnnees).toBe(10);
    });
    expect((await depot.ecritures()).some((e) => e.id.startsWith('acq-'))).toBe(false);
  });

  it('affiche le refus du dépôt', async () => {
    await monter();
    const u = userEvent.setup();
    await remplir(u);
    await u.clear(screen.getByLabelText("Compte d'immobilisation"));
    await u.type(screen.getByLabelText("Compte d'immobilisation"), '601');
    await u.click(screen.getByRole('button', { name: 'Enregistrer le bien' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/classe 2/);
  });

  it('un double appui n’enregistre qu’un bien et une écriture d’acquisition, puis l’option disparaît en modification', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await remplir(u);
    await u.click(screen.getByLabelText('Acquis cette année'));
    await u.click(screen.getByLabelText('Espèces'));
    await u.dblClick(screen.getByRole('button', { name: 'Enregistrer le bien' }));
    await screen.findByText('Réfrigérateur');
    expect(await depot.immobilisations()).toHaveLength(1);
    expect((await depot.ecritures()).filter((e) => e.id.startsWith('acq-'))).toHaveLength(1);
    await u.click(screen.getByRole('button', { name: 'Modifier Réfrigérateur' }));
    expect(screen.queryByLabelText('Acquis cette année')).toBeNull();
    expect(screen.getByText(/écriture d'acquisition de ce bien est déjà enregistrée/)).toBeTruthy();
  });
});
