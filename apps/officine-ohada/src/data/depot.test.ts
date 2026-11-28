import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { Depot } from './depot';
import { ErreurSaisie } from '../domain/ecritures';
import type { Operation } from '../domain/types';

const venteDuJour: Omit<Operation, 'id'> = {
  date: '2026-03-05',
  type: 'vente_jour',
  categorieId: 'vente_medicaments',
  libelle: 'Ventes du jour',
  montantTTC: 200000,
  repartition: [{ modeId: 'especes', montant: 200000 }],
  source: 'saisie',
};

const nouveau = () => 'test-' + crypto.randomUUID();

describe('Depot', () => {
  it('initialise les valeurs par défaut au premier lancement', async () => {
    const d = await Depot.ouvrir(nouveau());
    expect((await d.parametres()).pays).toBe('GA');
    expect((await d.comptes()).length).toBeGreaterThan(0);
    expect((await d.categories()).length).toBeGreaterThan(0);
    expect(await d.dateCloture()).toBeNull();
  });

  it('mémorise des valeurs arbitraires dans meta', async () => {
    const d = await Depot.ouvrir(nouveau());
    expect(await d.lireMeta('correspondance:a|b')).toBeUndefined();
    await d.ecrireMeta('correspondance:a|b', { date: 0, montant: 1 });
    expect(await d.lireMeta('correspondance:a|b')).toEqual({ date: 0, montant: 1 });
  });

  it('ajoute, modifie, supprime avec une écriture par opération', async () => {
    const d = await Depot.ouvrir(nouveau());
    const op = await d.ajouterOperation(venteDuJour);
    expect((await d.ecritures()).filter((e) => e.operationId === op.id)).toHaveLength(1);
    await d.modifierOperation({ ...op, montantTTC: 250000, repartition: [{ modeId: 'especes', montant: 250000 }] });
    const ecritures = (await d.ecritures()).filter((e) => e.operationId === op.id);
    expect(ecritures).toHaveLength(1);
    expect(ecritures[0].lignes[0].debit).toBe(250000);
    await d.supprimerOperation(op.id);
    expect(await d.operations()).toHaveLength(0);
    expect(await d.ecritures()).toHaveLength(0);
  });

  it('refuse toute écriture dans une période clôturée', async () => {
    const d = await Depot.ouvrir(nouveau());
    const op = await d.ajouterOperation(venteDuJour);
    await d.cloturerPeriode('2026-03-31');
    expect(await d.dateCloture()).toBe('2026-03-31');
    await expect(d.modifierOperation(op)).rejects.toThrow(/période clôturée/);
    await expect(d.modifierOperation({ ...op, date: '2026-04-10' })).rejects.toThrow(/période clôturée/);
    await expect(d.supprimerOperation(op.id)).rejects.toThrow(/période clôturée/);
    await expect(d.ajouterOperation({ ...venteDuJour, date: '2026-03-10' })).rejects.toThrow(/période clôturée/);
    await expect(d.enregistrerOuverture([{ compte: '521', montant: 1000, sens: 'debit' }], '2026-01-01'))
      .rejects.toThrow(/période clôturée/);
    // Une date postérieure à la clôture reste possible
    await d.ajouterOperation({ ...venteDuJour, date: '2026-04-01' });
  });

  it("refuse de déplacer une opération ouverte dans la période clôturée", async () => {
    const d = await Depot.ouvrir(nouveau());
    const op = await d.ajouterOperation({ ...venteDuJour, date: '2026-04-10' });
    await d.cloturerPeriode('2026-03-31');
    await expect(d.modifierOperation({ ...op, date: '2026-03-15' })).rejects.toThrow(/période clôturée/);
    expect((await d.operations())[0].date).toBe('2026-04-10');
    expect((await d.ecritures())[0].date).toBe('2026-04-10');
  });

  it("garde les lignes de l'écriture quand seul le libellé change", async () => {
    const d = await Depot.ouvrir(nouveau());
    const op = await d.ajouterOperation({ ...venteDuJour, montantTTC: 118000, repartition: [{ modeId: 'especes', montant: 118000 }] });
    const p = await d.parametres();
    await d.enregistrerParametres({ ...p, tvaMedicaments: { ...p.tvaMedicaments, statut: 'taxable' } });
    await d.modifierOperation({ ...op, libelle: 'Ventes du 5 mars', tiers: 'Comptoir' });
    const ecritures = (await d.ecritures()).filter((e) => e.operationId === op.id);
    expect(ecritures).toHaveLength(1);
    expect(ecritures[0].libelle).toBe('Ventes du 5 mars');
    expect(ecritures[0].lignes.some((l) => l.compte === '4431')).toBe(false);
    // Un changement de montant régénère l'écriture avec le statut TVA actuel.
    await d.modifierOperation({ ...op, montantTTC: 236000, repartition: [{ modeId: 'especes', montant: 236000 }] });
    const regeneree = (await d.ecritures()).filter((e) => e.operationId === op.id);
    expect(regeneree).toHaveLength(1);
    expect(regeneree[0].lignes.find((l) => l.compte === '4431')?.credit).toBe(36000);
  });

  it('valide la date de clôture et interdit de rouvrir une période', async () => {
    const nom = nouveau();
    const d = await Depot.ouvrir(nom);
    await d.cloturerPeriode('2026-03-31');
    await expect(d.cloturerPeriode('2026-02-28')).rejects.toThrow(ErreurSaisie);
    expect(await d.dateCloture()).toBe('2026-03-31');
    await expect(d.cloturerPeriode('31/03/2026')).rejects.toThrow(ErreurSaisie);
    await expect(d.cloturerPeriode('')).rejects.toThrow(ErreurSaisie);
    await expect(d.cloturerPeriode('2026-02-30')).rejects.toThrow(ErreurSaisie);
    expect(await d.dateCloture()).toBe('2026-03-31');
    await d.cloturerPeriode('2026-06-30');
    expect(await (await Depot.ouvrir(nom)).dateCloture()).toBe('2026-06-30');
  });

  it("n'écrit rien pour une saisie invalide", async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.cloturerPeriode('2026-03-31');
    await expect(d.ajouterOperation({ ...venteDuJour, date: '2026-04-02', repartition: [] })).rejects.toThrow(ErreurSaisie);
    expect(await d.operations({ du: '2026-04-01' })).toHaveLength(0);
    expect(await d.ecritures()).toHaveLength(0);
  });

  it('conserve les données à la réouverture', async () => {
    const nom = nouveau();
    const d = await Depot.ouvrir(nom);
    await d.ajouterOperation(venteDuJour);
    const d2 = await Depot.ouvrir(nom);
    expect(await d2.operations()).toHaveLength(1);
  });

  it('filtre les opérations par période et type', async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ajouterOperation(venteDuJour);
    await d.ajouterOperation({ ...venteDuJour, date: '2026-04-05' });
    expect(await d.operations({ du: '2026-04-01' })).toHaveLength(1);
    expect(await d.operations({ au: '2026-03-31' })).toHaveLength(1);
    expect(await d.operations({ type: 'achat' })).toHaveLength(0);
  });

  it("remplace l'écriture d'ouverture", async () => {
    const d = await Depot.ouvrir(nouveau());
    const r1 = await d.enregistrerOuverture([{ compte: '521', montant: 1000, sens: 'debit' }], '2026-01-01');
    expect(r1.ecart).toBe(1000);
    await d.enregistrerOuverture([{ compte: '571', montant: 500, sens: 'debit' }], '2026-01-01');
    expect((await d.ecritures()).filter((e) => e.journal === 'AN')).toHaveLength(1);
  });

  it("liste les empreintes d'import non vides", async () => {
    const d = await Depot.ouvrir(nouveau());
    await d.ajouterOperation({ ...venteDuJour, source: 'import', empreinteImport: 'abc' });
    await d.ajouterOperation(venteDuJour);
    expect(await d.empreintesImport()).toEqual(new Set(['abc']));
  });
});
