import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Etats } from './Etats';
import { App } from './App';
import { Depot } from '../data/depot';
import { telecharger } from './telecharger';
import { PROVISOIRE } from '../export/etats-tableaux';

let role: 'proprietaire' | 'comptable' | 'saisie' | null = null;
vi.mock('./SyncContext', () => ({ useSync: () => ({ role, etat: 'local', refus: [], officineId: null }) }));
vi.mock('./telecharger', () => ({ telecharger: vi.fn() }));

let compteur = 0;
async function preparer(remplir?: (d: Depot) => Promise<void>) {
  const nom = `test-etats-ui-${Date.now()}-${compteur++}`;
  const depot = await Depot.ouvrir(nom);
  await depot.enregistrerParametres({ ...(await depot.parametres()), exercice: { debut: '2026-01-01', fin: '2026-12-31' } });
  await remplir?.(depot);
  return { depot, nom };
}
const vente = (d: Depot) => d.ajouterOperation({
  date: '2026-03-10', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
  montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 200000 }], source: 'saisie',
}).then(() => undefined);

async function monter(remplir?: (d: Depot) => Promise<void>) {
  const { depot, nom } = await preparer(remplir);
  render(<DepotProvider nom={nom}><Etats /></DepotProvider>);
  return depot;
}
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); role = null; window.location.hash = ''; });

async function systemeNormal(u: ReturnType<typeof userEvent.setup>) {
  await u.selectOptions(await screen.findByLabelText('Système'), 'normal');
}

describe('écran États financiers', () => {
  it('propose le système selon le chiffre d’affaires et le seuil', async () => {
    await monter(vente);
    expect(await screen.findByText(/Proposé : SMT/)).toBeTruthy();
    expect(screen.getByText(/Proposé : SMT/).textContent).toMatch(/169\s492/); // CA HT (XB)
  });

  it('affiche les onglets du système normal et des contrôles verts sur un jeu équilibré', async () => {
    await monter(vente);
    const u = userEvent.setup();
    await systemeNormal(u);
    for (const nom of ['Bilan', 'Compte de résultat', 'TFT', 'Notes']) {
      expect(await screen.findByRole('tab', { name: nom })).toBeTruthy();
    }
    const controles = screen.getByRole('region', { name: 'Contrôles' });
    const items = within(controles).getAllByRole('listitem');
    expect(items.length).toBeGreaterThan(2);
    for (const li of items) expect(li.className).toContain('ok');
    expect(within(controles).queryByText(/✗/)).toBeNull();
    await u.click(screen.getByRole('tab', { name: 'Compte de résultat' }));
    expect(await screen.findByText("CHIFFRE D'AFFAIRES")).toBeTruthy();
  });

  it('en SMT, affiche l’onglet Recettes et dépenses', async () => {
    await monter(vente);
    expect(await screen.findByRole('tab', { name: 'Recettes et dépenses' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Bilan' })).toBeNull();
  });

  it('exporte en Excel et en PDF sous le nom comptes-annuels-<année>', async () => {
    await monter(vente);
    const u = userEvent.setup();
    await systemeNormal(u);
    await u.click(await screen.findByRole('button', { name: 'Exporter en Excel' }));
    expect(telecharger).toHaveBeenCalledWith('comptes-annuels-2026.xlsx', expect.any(ArrayBuffer));
    await u.click(screen.getByRole('button', { name: 'Exporter en PDF' }));
    await waitFor(() => expect(telecharger).toHaveBeenCalledWith('comptes-annuels-2026.pdf', expect.any(Blob), 'application/pdf'));
  });

  it('désactive les exports et montre l’écart quand un contrôle échoue', async () => {
    // Une charge dans le bilan d'ouverture entre dans CJ mais pas dans XI.
    await monter(async (d) => {
      await d.enregistrerOuverture([
        { compte: '6222', sens: 'debit', montant: 100000 }, { compte: '571', sens: 'credit', montant: 100000 },
      ], '2026-01-01');
    });
    const u = userEvent.setup();
    await systemeNormal(u);
    const controles = await screen.findByRole('region', { name: 'Contrôles' });
    expect(within(controles).getAllByText(/✗/).length).toBeGreaterThan(0);
    expect((screen.getByRole('button', { name: 'Exporter en Excel' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Exporter en PDF' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('refus-export').textContent).toMatch(/Contrôle en échec : Résultat du bilan/);
  });

  it('saisit les chiffres N-1 du premier exercice et les reprend au compte de résultat', async () => {
    const depot = await monter(vente);
    const u = userEvent.setup();
    await systemeNormal(u);
    await u.type(await screen.findByLabelText('N-1 TA — Ventes de marchandises'), '150000');
    await u.click(screen.getByRole('button', { name: 'Enregistrer les chiffres N-1' }));
    await waitFor(async () => expect(await depot.lireN1('2026')).toEqual({ TA: 150000 }));
    await u.click(screen.getByRole('tab', { name: 'Compte de résultat' }));
    const ligne = (await screen.findByText('Ventes de marchandises')).closest('tr')!;
    await waitFor(() => expect(ligne.textContent).toMatch(/150\s000/));
  });

  it('propose les exercices clôturés', async () => {
    await monter(async (d) => {
      await vente(d);
      await d.cloturerExercice(0);
    });
    const choix = await screen.findByLabelText('Exercice') as HTMLSelectElement;
    expect([...choix.options].map((o) => o.value)).toEqual(['2027', '2026']);
    const u = userEvent.setup();
    await u.selectOptions(choix, '2026');
    await systemeNormal(u);
    await u.click(await screen.findByRole('button', { name: 'Exporter en Excel' }));
    expect(telecharger).toHaveBeenCalledWith('comptes-annuels-2026.xlsx', expect.any(ArrayBuffer));
  });

  it('premier exercice court clôturé : proposé avec ses dates réelles', async () => {
    await monter(async (d) => {
      await d.enregistrerParametres({ ...(await d.parametres()), exercice: { debut: '2026-06-01', fin: '2026-12-31' } });
      await d.ajouterOperation({
        date: '2026-07-10', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
        montantTTC: 200000, repartition: [{ modeId: 'especes', montant: 200000 }], source: 'saisie',
      });
      await d.cloturerExercice(0);
    });
    const u = userEvent.setup();
    await u.selectOptions(await screen.findByLabelText('Exercice'), '2026');
    expect(await screen.findByText(/Exercice du 01\/06\/2026 au 31\/12\/2026/)).toBeTruthy();
    await u.selectOptions(screen.getByLabelText('Exercice'), '2027');
    expect(await screen.findByText(/Exercice du 01\/01\/2027 au 31\/12\/2027/)).toBeTruthy();
  });

  it('bandeau « États provisoires » pour l’exercice en cours seulement', async () => {
    await monter(async (d) => {
      await vente(d);
      await d.cloturerExercice(0);
      await d.ajouterOperation({
        date: '2027-02-10', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
        montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
      });
    });
    const choix = await screen.findByLabelText('Exercice') as HTMLSelectElement;
    expect(choix.value).toBe('2027');
    expect(screen.getByText(PROVISOIRE)).toBeTruthy();
    const u = userEvent.setup();
    await u.selectOptions(choix, '2026');
    await waitFor(() => expect(screen.queryByText(PROVISOIRE)).toBeNull());
  });

  it('sélectionne le dernier exercice clôturé tant que l’exercice en cours est sans mouvement', async () => {
    await monter(async (d) => {
      await vente(d);
      await d.cloturerExercice(0); // seul l'à-nouveau 2027 est daté de l'exercice en cours
    });
    const choix = await screen.findByLabelText('Exercice') as HTMLSelectElement;
    expect(choix.value).toBe('2026');
    expect(screen.queryByText(PROVISOIRE)).toBeNull();
    const u = userEvent.setup();
    await u.selectOptions(choix, '2027');
    expect(await screen.findByText(PROVISOIRE)).toBeTruthy();
  });

  it('un double appui n’enregistre les chiffres N-1 qu’une fois', async () => {
    await monter(vente);
    const ecrire = vi.spyOn(Depot.prototype, 'ecrireN1');
    const u = userEvent.setup();
    await systemeNormal(u);
    await u.type(await screen.findByLabelText('N-1 TA — Ventes de marchandises'), '150000');
    await u.dblClick(screen.getByRole('button', { name: 'Enregistrer les chiffres N-1' }));
    await screen.findByText('Chiffres N-1 enregistrés.').catch(() => undefined);
    await waitFor(() => expect(ecrire).toHaveBeenCalled());
    expect(ecrire).toHaveBeenCalledTimes(1);
  });

  it('affiche une erreur si les données ne se lisent pas', async () => {
    vi.spyOn(Depot.prototype, 'immobilisations').mockRejectedValue(new Error('panne'));
    await monter(vente);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Impossible de lire les données/);
  });
});

describe('routes réservées', () => {
  it('refuse Clôture, Immobilisations et États financiers au rôle saisie', async () => {
    role = 'saisie';
    const { nom } = await preparer();
    render(<DepotProvider nom={nom}><App /></DepotProvider>);
    for (const chemin of ['#/cloture', '#/immobilisations', '#/etats']) {
      window.location.hash = chemin;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      expect(await screen.findByText('Accès réservé au propriétaire et au comptable')).toBeTruthy();
    }
    expect(screen.queryByRole('link', { name: 'États financiers' })).toBeNull();
  });

  it('ouvre les trois écrans au comptable et les lie depuis l’accueil', async () => {
    role = 'comptable';
    const { nom } = await preparer();
    render(<DepotProvider nom={nom}><App /></DepotProvider>);
    for (const nomLien of ['États financiers', 'Immobilisations', 'Clôture']) {
      expect(await screen.findByRole('link', { name: nomLien })).toBeTruthy();
    }
    for (const [chemin, titre] of [['#/cloture', 'Clôture'], ['#/immobilisations', 'Immobilisations'], ['#/etats', 'États financiers']]) {
      window.location.hash = chemin;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(titre));
      expect(screen.queryByText('Accès réservé au propriétaire et au comptable')).toBeNull();
    }
  });
});
