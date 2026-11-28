import 'fake-indexeddb/auto';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Operations } from './Operations';
import { Depot } from '../data/depot';
import { formaterMontant } from '../domain/montant';

let compteur = 0;
const vente = (date: string, montant: number) => ({
  date, type: 'vente_jour' as const, categorieId: 'vente_parapharmacie', libelle: `Ventes ${date}`,
  montantTTC: montant, repartition: [{ modeId: 'especes', montant }], source: 'saisie' as const,
});
async function monter() {
  const nom = `test-ops-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  return { depot, rendre: () => render(<DepotProvider nom={nom}><Operations /></DepotProvider>) };
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('écran Opérations', () => {
  it('affiche l\'opération puis la supprime après confirmation', async () => {
    const { depot, rendre } = await monter();
    await depot.ajouterOperation(vente('2026-03-05', 200000));
    rendre();
    const item = (await screen.findByText('Ventes 2026-03-05')).closest('li')!;
    expect(item.textContent).toContain('05/03/2026');
    expect(item.textContent).toContain('Vente de parapharmacie');
    expect(item.textContent).toContain(formaterMontant(200000));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await userEvent.click(within(item).getByRole('button', { name: 'Supprimer' }));
    expect(confirm).toHaveBeenCalled();
    expect(await screen.findByText('Aucune opération sur cette période.')).toBeTruthy();
    expect(await depot.operations()).toHaveLength(0);
  });

  it('ne supprime rien si la confirmation est refusée', async () => {
    const { depot, rendre } = await monter();
    await depot.ajouterOperation(vente('2026-03-05', 1000));
    rendre();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.click(await screen.findByRole('button', { name: 'Supprimer' }));
    expect(await depot.operations()).toHaveLength(1);
  });

  it('modifie une opération avec le formulaire prérempli', async () => {
    const { depot, rendre } = await monter();
    await depot.ajouterOperation(vente('2026-03-05', 1000));
    rendre();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Modifier' }));
    const champ = await screen.findByLabelText('Montant total (FCFA)');
    expect((champ as HTMLInputElement).value).toBe('1000');
    await u.clear(champ);
    await u.type(champ, '2500');
    await u.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText(/2\s500\sFCFA/);
    expect((await depot.operations())[0].montantTTC).toBe(2500);
  });

  it('liste par date décroissante et verrouille une période clôturée', async () => {
    const { depot, rendre } = await monter();
    await depot.ajouterOperation(vente('2026-01-10', 1000));
    await depot.ajouterOperation(vente('2026-03-10', 2000));
    await depot.cloturerPeriode('2026-01-31');
    rendre();
    const items = await screen.findAllByRole('listitem');
    expect(items[0].textContent).toContain('10/03/2026');
    expect(items[1].textContent).toContain('Période clôturée');
    expect((within(items[1]).getByRole('button', { name: 'Supprimer' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(items[0]).getByRole('button', { name: 'Supprimer' }) as HTMLButtonElement).disabled).toBe(false);
  });
});
