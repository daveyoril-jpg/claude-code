import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Cloture } from './Cloture';
import { Depot } from '../data/depot';

let sync: { role: 'proprietaire' | 'comptable' | 'saisie' | null; officineId: string | null } = { role: null, officineId: null };
vi.mock('./SyncContext', () => ({ useSync: () => sync }));

let compteur = 0;
async function monter(preparer?: (d: Depot) => Promise<void>) {
  const nom = `test-cloture-ui-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  await depot.enregistrerParametres({ ...(await depot.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
  await depot.ajouterOperation({
    date: '2026-03-10', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
    montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 200000 }], source: 'saisie',
  });
  await preparer?.(depot);
  render(<DepotProvider nom={nom}><Cloture /></DepotProvider>);
  return depot;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); sync = { role: null, officineId: null }; });

const suivant = () => screen.getByRole('button', { name: 'Suivant' }) as HTMLButtonElement;

describe('assistant de clôture', () => {
  it('affiche les vérifications puis bloque « Suivant » tant que le stock est vide', async () => {
    await monter();
    const u = userEvent.setup();
    expect(await screen.findByText(/✓ Balance équilibrée/)).toBeTruthy();
    expect(screen.queryByText(/Synchronisation/)).toBeNull(); // mode local : pas de contrôle de synchronisation
    await u.click(suivant());
    const stock = await screen.findByLabelText('Stock au 31/12/2026 (FCFA)');
    expect(suivant().disabled).toBe(true);
    await u.type(stock, '0');
    expect(suivant().disabled).toBe(false);
  });

  it('en ligne, refuse de continuer tant que des modifications restent à envoyer', async () => {
    sync = { role: 'proprietaire', officineId: 'off-1' };
    await monter();
    expect(await screen.findByText(/✗ Synchronisation à jour/)).toBeTruthy();
    expect(suivant().disabled).toBe(true);
  });

  it('parcours complet : aperçu, affectation 104, confirmation, puis exercice suivant', async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Suivant' }));
    await u.type(await screen.findByLabelText('Stock au 31/12/2026 (FCFA)'), '50000');
    await u.click(suivant());

    expect(await screen.findByText('Constatation du stock final')).toBeTruthy();
    expect(screen.getByTestId('resultat-avant').textContent).toMatch(/169\s492/); // ventes HT (TVA 18 %)
    expect(screen.getByTestId('resultat-apres').textContent).toMatch(/219\s492/); // + stock final 50 000
    await u.click(suivant());

    const compte = await screen.findByLabelText("Compte d'affectation du résultat") as HTMLInputElement;
    expect(compte.value).toBe('104');
    const confirmer = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await u.click(screen.getByRole('button', { name: "Clôturer l'exercice" }));
    expect(confirmer).toHaveBeenCalledWith("La clôture est définitive pour l'exercice 2026. Continuer ?");

    expect(await screen.findByText('Exercice 2026 clôturé')).toBeTruthy();
    const p = await depot.parametres();
    expect(p.exercice).toEqual({ debut: '2027-01-01', fin: '2027-12-31' });
    expect(p.exercicesClotures).toEqual(['2026']);
    expect(await screen.findByRole('heading', { name: /Exercice 2027/ })).toBeTruthy();
    expect(await screen.findByText(/✓ Balance équilibrée/)).toBeTruthy();
  });

  it("n'écrit rien si la confirmation est refusée", async () => {
    const depot = await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Suivant' }));
    await u.type(await screen.findByLabelText('Stock au 31/12/2026 (FCFA)'), '0');
    await u.click(suivant());
    await screen.findByTestId('resultat-apres');
    await u.click(suivant());
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    await u.click(await screen.findByRole('button', { name: "Clôturer l'exercice" }));
    await waitFor(async () => expect((await depot.parametres()).exercicesClotures).toEqual([]));
    expect(screen.queryByText('Exercice 2026 clôturé')).toBeNull();
  });

  it('affiche le refus du dépôt (compte d\'affectation invalide)', async () => {
    await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Suivant' }));
    await u.type(await screen.findByLabelText('Stock au 31/12/2026 (FCFA)'), '0');
    await u.click(suivant());
    await screen.findByTestId('resultat-apres');
    await u.click(suivant());
    const compte = await screen.findByLabelText("Compte d'affectation du résultat");
    await u.clear(compte);
    await u.type(compte, '601');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await u.click(screen.getByRole('button', { name: "Clôturer l'exercice" }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/classe 1/);
  });

  it('garde le compte d’affectation saisi à la main en revenant en arrière', async () => {
    await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Suivant' }));
    await u.type(await screen.findByLabelText('Stock au 31/12/2026 (FCFA)'), '0');
    await u.click(suivant());
    await screen.findByTestId('resultat-apres');
    await u.click(suivant());
    const compte = await screen.findByLabelText("Compte d'affectation du résultat");
    await u.clear(compte);
    await u.type(compte, '1041');
    await u.click(screen.getByRole('button', { name: 'Précédent' }));
    await u.click(screen.getByRole('button', { name: 'Précédent' }));
    await u.click(suivant());
    await screen.findByTestId('resultat-apres');
    await u.click(suivant());
    expect((await screen.findByLabelText("Compte d'affectation du résultat") as HTMLInputElement).value).toBe('1041');
  });

  it('efface « Exercice … clôturé » quand l’assistant repart', async () => {
    await monter();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Suivant' }));
    await u.type(await screen.findByLabelText('Stock au 31/12/2026 (FCFA)'), '0');
    await u.click(suivant());
    await screen.findByTestId('resultat-apres');
    await u.click(suivant());
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await u.click(await screen.findByRole('button', { name: "Clôturer l'exercice" }));
    await screen.findByText('Exercice 2026 clôturé');
    await screen.findByRole('heading', { name: /Exercice 2027/ });
    await u.click(await screen.findByRole('button', { name: 'Suivant' }));
    expect(screen.queryByText('Exercice 2026 clôturé')).toBeNull();
  });

  it('affiche une erreur si les données ne se lisent pas', async () => {
    vi.spyOn(Depot.prototype, 'fileSync').mockRejectedValue(new Error('panne'));
    await monter();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Impossible de lire les données/);
  });
});
