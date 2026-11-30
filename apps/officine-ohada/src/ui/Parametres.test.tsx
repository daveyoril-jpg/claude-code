import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DepotProvider } from './DepotContext';
import { Parametres } from './Parametres';
import { Saisir } from './Saisir';
import { Depot } from '../data/depot';
import { exporterSauvegarde } from '../export/sauvegarde';

let compteur = 0;
const nomBase = () => `test-param-${Date.now()}-${compteur++}`;
const monter = (nom: string, ecran = <Parametres />) => render(<DepotProvider nom={nom}>{ecran}</DepotProvider>);

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('écran Paramètres', () => {
  it('propose le régime réel simplifié par défaut et conserve un changement après rechargement', async () => {
    const nom = nomBase();
    await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    const regime = (await screen.findByLabelText('Régime fiscal')) as HTMLSelectElement;
    expect(regime.value).toBe('reel_simplifie');
    await u.selectOptions(regime, 'reel_normal');
    await u.click(screen.getByRole('button', { name: 'Enregistrer les paramètres' }));
    await screen.findByText('Paramètres enregistrés');
    cleanup();
    monter(nom);
    expect(((await screen.findByLabelText('Régime fiscal')) as HTMLSelectElement).value).toBe('reel_normal');
  });

  it("enregistre l'identité de l'officine (ville Lastoursville par défaut)", async () => {
    const nom = nomBase();
    const depot = await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    expect(await screen.findByRole('heading', { name: "Identité de l'officine" })).toBeTruthy();
    expect((screen.getByLabelText('Ville') as HTMLInputElement).value).toBe('Lastoursville');
    await u.type(screen.getByLabelText('Raison sociale'), 'Pharmacie de la Lolo');
    await u.type(screen.getByLabelText('NIF'), '202601234A');
    await u.type(screen.getByLabelText('RCCM'), 'GA-LBV-2026-A-0042');
    await u.type(screen.getByLabelText('Adresse'), 'Quartier Mitendi');
    await u.type(screen.getByLabelText("Nom de l'exploitant"), 'Dr Nzamba');
    await u.click(screen.getByRole('button', { name: 'Enregistrer les paramètres' }));
    await screen.findByText('Paramètres enregistrés');
    expect((await depot.parametres()).identite).toEqual({
      raisonSociale: 'Pharmacie de la Lolo', nif: '202601234A', rccm: 'GA-LBV-2026-A-0042',
      adresse: 'Quartier Mitendi', ville: 'Lastoursville', exploitant: 'Dr Nzamba',
    });
    cleanup();
    monter(nom);
    expect(((await screen.findByLabelText('Raison sociale')) as HTMLInputElement).value).toBe('Pharmacie de la Lolo');
  });

  it('montre la proposition SMT/normal avec le CA de l\'exercice', async () => {
    const nom = nomBase();
    const depot = await Depot.ouvrir(nom);
    const annee = new Date().getFullYear();
    await depot.ajouterOperation({
      date: `${annee}-02-01`, type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
      montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }], source: 'saisie',
    });
    monter(nom);
    expect(await screen.findByText(/Proposition : SMT/)).toBeTruthy();
    expect(screen.getByText(/CA HT de l'exercice : 100\s000\sFCFA/)).toBeTruthy();
  });

  it('affiche la mention « à vérifier » et la source pour les médicaments', async () => {
    const nom = nomBase();
    await Depot.ouvrir(nom);
    monter(nom);
    expect(await screen.findByText(/à vérifier/i)).toBeTruthy();
    expect(screen.getByLabelText('Source')).toBeTruthy();
  });

  it('ajoute un mode de paiement lié à un nouveau compte, visible dans Saisir', async () => {
    const nom = nomBase();
    const depot = await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Libellé du mode de paiement'), 'Moov Money');
    await u.type(screen.getByLabelText('Compte du mode de paiement'), '5522');
    await u.click(screen.getByRole('button', { name: 'Ajouter le mode de paiement' }));
    await screen.findByText('Mode de paiement ajouté');
    const p = await depot.parametres();
    expect(p.modesPaiement.find((m) => m.id === 'moov_money')).toMatchObject({ libelle: 'Moov Money', compte: '5522' });
    expect((await depot.comptes()).find((c) => c.numero === '5522')?.libelle).toBe('Moov Money');

    cleanup();
    monter(nom, <Saisir />);
    await u.click(await screen.findByRole('button', { name: 'Ventes du jour' }));
    expect(await screen.findByLabelText('Moov Money')).toBeTruthy();
  });

  it('génère une ligne 4431 après passage des médicaments en taxable', async () => {
    const nom = nomBase();
    const depot = await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    await u.selectOptions(await screen.findByLabelText('Statut TVA des médicaments'), 'taxable');
    await u.click(screen.getByRole('button', { name: 'Enregistrer les paramètres' }));
    await screen.findByText('Paramètres enregistrés');
    await depot.ajouterOperation({
      date: '2026-05-05', type: 'vente_jour', categorieId: 'vente_medicaments', libelle: 'Ventes médicaments',
      montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }], source: 'saisie',
    });
    const lignes = (await depot.ecritures()).flatMap((e) => e.lignes);
    expect(lignes.find((l) => l.compte === '4431')?.credit).toBe(18000);
  });

  it('ajoute une catégorie et un compte, et clôture une période', async () => {
    const nom = nomBase();
    const depot = await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Numéro du compte'), '6055');
    await u.type(screen.getByLabelText('Libellé du compte'), 'Fournitures de bureau');
    await u.click(screen.getByRole('button', { name: 'Enregistrer le compte' }));
    await waitFor(async () => expect((await depot.comptes()).some((c) => c.numero === '6055')).toBe(true));

    await u.type(screen.getByLabelText('Libellé de la catégorie'), 'Bureau');
    await u.selectOptions(screen.getByLabelText('Type de la catégorie'), 'depense');
    await u.selectOptions(screen.getByLabelText('Compte de la catégorie'), '6055');
    await u.click(screen.getByRole('button', { name: 'Enregistrer la catégorie' }));
    await waitFor(async () => expect((await depot.categories()).some((c) => c.id === 'bureau' && c.compte === '6055')).toBe(true));

    await u.type(screen.getByLabelText('Clôturer jusqu\'au'), '2026-03-31');
    await u.click(screen.getByRole('button', { name: 'Clôturer la période' }));
    expect(await screen.findByText(/Période clôturée jusqu'au 31\/03\/2026/)).toBeTruthy();
    await u.clear(screen.getByLabelText('Clôturer jusqu\'au'));
    await u.type(screen.getByLabelText('Clôturer jusqu\'au'), '2026-01-31');
    await u.click(screen.getByRole('button', { name: 'Clôturer la période' }));
    expect((await screen.findAllByRole('alert'))[0].textContent).toMatch(/ne peut pas être rouverte/);
  });

  it('sauvegarde, puis refuse un fichier invalide à la restauration', async () => {
    const nom = nomBase();
    await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    expect(await screen.findByText("La restauration n'est possible que sur une application vide (nouvel appareil ou navigateur).")).toBeTruthy();
    expect(screen.queryByText(/remplace toutes les données/)).toBeNull();
    await u.click(await screen.findByRole('button', { name: 'Télécharger la sauvegarde' }));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    const fichier = new File(['pas un classeur'], 'x.xlsx');
    await u.upload(screen.getByLabelText('Restaurer une sauvegarde'), fichier);
    expect((await screen.findByRole('alert')).textContent).toMatch(/\S/);
  });

  it('conserve les modifications non enregistrées quand une autre section est enregistrée', async () => {
    const nom = nomBase();
    await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    await u.selectOptions(await screen.findByLabelText('Régime fiscal'), 'reel_normal');
    await u.type(screen.getByLabelText('Libellé du mode de paiement'), 'Moov Money');
    await u.type(screen.getByLabelText('Compte du mode de paiement'), '5522');
    await u.click(screen.getByRole('button', { name: 'Ajouter le mode de paiement' }));
    await screen.findByText('Mode de paiement ajouté');
    expect((screen.getByLabelText('Régime fiscal') as HTMLSelectElement).value).toBe('reel_normal');
  });

  it('ne restaure rien si la confirmation est refusée', async () => {
    const source = await Depot.ouvrir(nomBase());
    await source.ajouterOperation({
      date: '2026-05-05', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
      montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
    });
    const tampon = await exporterSauvegarde(source);
    const nom = nomBase();
    const cible = await Depot.ouvrir(nom);
    (window.confirm as ReturnType<typeof vi.fn>).mockReturnValue(false);
    monter(nom);
    const u = userEvent.setup();
    await u.upload(await screen.findByLabelText('Restaurer une sauvegarde'), new File([tampon], 's.xlsx'));
    expect(screen.queryByText('Sauvegarde restaurée')).toBeNull();
    expect(await cible.operations()).toHaveLength(0);
  });

  it('restaure une sauvegarde exportée depuis un autre dépôt', async () => {
    const source = await Depot.ouvrir(nomBase());
    await source.ajouterOperation({
      date: '2026-05-05', type: 'vente_jour', categorieId: 'vente_parapharmacie', libelle: 'Ventes',
      montantTTC: 1000, repartition: [{ modeId: 'especes', montant: 1000 }], source: 'saisie',
    });
    const tampon = await exporterSauvegarde(source);
    const nom = nomBase();
    const cible = await Depot.ouvrir(nom);
    monter(nom);
    const u = userEvent.setup();
    await u.upload(await screen.findByLabelText('Restaurer une sauvegarde'), new File([tampon], 's.xlsx'));
    expect(await screen.findByText('Sauvegarde restaurée')).toBeTruthy();
    expect(await cible.operations()).toHaveLength(1);
  });
});
