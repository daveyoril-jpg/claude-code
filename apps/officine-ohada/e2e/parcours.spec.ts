import { expect, test, type Page } from '@playwright/test';
import * as XLSX from 'xlsx';

const ROUTES = ['/', '/saisir', '/operations', '/importer', '/comptabilite', '/ouverture', '/parametres'];

/** Classeur du modèle d'import, rempli de 3 lignes (catégories données par leur libellé). */
function classeurImport(annee: number): Buffer {
  const lignes = [
    ['Date', 'Catégorie', 'Libellé', 'Montant total', 'Espèces', 'Airtel Money'],
    [`${annee}-03-05`, 'Vente de médicaments', 'Ventes du 5 mars', 150000, 100000, 50000],
    [`${annee}-03-06`, 'Loyer', 'Loyer de mars', 80000, 80000, null],
    [`${annee}-03-07`, 'Vente de médicaments', 'Ventes du 7 mars', 90000, 90000, null],
  ];
  const feuille = XLSX.utils.aoa_to_sheet(lignes);
  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuille, 'Saisie');
  return Buffer.from(XLSX.write(classeur, { type: 'buffer', bookType: 'xlsx' }));
}

async function aller(page: Page, nom: string) {
  await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: nom }).click();
  await expect(page.getByRole('heading', { level: 1, name: nom })).toBeVisible();
}

async function pasDeDebordement(page: Page) {
  const largeur = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(largeur).toBeLessThanOrEqual(360);
}

test('parcours complet : ouverture, saisies, import, balance, export, rechargement, hors ligne', async ({ page, context }, info) => {
  const mobile = info.project.name === 'mobile';
  const annee = new Date().getFullYear();

  await page.goto('/#/ouverture');
  await expect(page.getByRole('heading', { level: 1, name: 'Ouverture' })).toBeVisible();
  // Le service worker doit être actif avant de passer hors ligne.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });

  // 1. Bilan d'ouverture : caisse 300 000, stock 2 000 000, fournisseur 800 000.
  const lignesOuverture: [string, string, 'debit' | 'credit'][] = [
    ['571', '300000', 'debit'],
    ['31', '2000000', 'debit'],
    ['401', '800000', 'credit'],
  ];
  for (const [i, [compte, montant, sens]] of lignesOuverture.entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Ajouter une ligne' }).click();
    await page.getByLabel(`Compte ${i + 1}`).selectOption(compte);
    await page.getByLabel(`Montant ${i + 1}`).fill(montant);
    await page.getByLabel(`Sens ${i + 1}`).selectOption(sens);
  }
  await page.getByRole('button', { name: "Enregistrer le bilan d'ouverture" }).click();
  await expect(page.getByRole('status')).toContainText("Écart porté au compte de l'exploitant");

  // 2. Vente du jour 200 000 dont 50 000 en Airtel Money.
  await aller(page, 'Saisir');
  await page.getByRole('button', { name: 'Ventes du jour', exact: true }).click();
  await page.getByLabel('Montant total (FCFA)').fill('200000');
  await page.getByLabel('Airtel Money', { exact: true }).fill('50000');
  await expect(page.getByLabel('Espèces', { exact: true })).toHaveValue('150000');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('status')).toHaveText('Opération enregistrée');

  // 3. Achat à crédit 500 000.
  await page.getByRole('button', { name: 'Achat', exact: true }).click();
  await page.getByLabel('Montant total (FCFA)').fill('500000');
  await page.getByLabel('À crédit').check();
  await page.getByLabel('Fournisseur (obligatoire)').fill('Grossiste Santé');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('status')).toHaveText('Opération enregistrée');

  // 4. Import du modèle rempli de 3 lignes.
  await aller(page, 'Importer');
  await page.locator('input[type=file]').setInputFiles({
    name: 'modele-rempli.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: classeurImport(annee),
  });
  await expect(page.getByText('3 opérations valides')).toBeVisible();
  await page.getByRole('button', { name: 'Importer 3 opérations' }).click();
  await expect(page.getByText('3 opérations importées')).toBeVisible();

  // 5. Balance équilibrée.
  await aller(page, 'Comptabilité');
  await page.getByRole('tab', { name: 'Balance' }).click();
  const totaux = page.locator('tfoot td.num');
  await expect(totaux).toHaveCount(4);
  const [debit, credit] = await totaux.allTextContents();
  expect(debit).toBe(credit);
  expect(debit).not.toMatch(/^0\s/);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // 6. Export Excel.
  const [telechargement] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Exporter en Excel' }).click(),
  ]);
  expect(telechargement.suggestedFilename()).toBe('comptabilite-officine.xlsx');

  // 7. Largeur : aucun débordement horizontal à 360 px, sur chaque écran.
  if (mobile) {
    for (const chemin of ROUTES) {
      await page.evaluate((c) => { window.location.hash = c; }, chemin);
      await page.waitForFunction((c) => window.location.hash === `#${c}`, chemin);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await pasDeDebordement(page);
    }
    await page.evaluate(() => { window.location.hash = '/comptabilite'; });
    for (const onglet of ['Journal', 'Grand livre', 'Balance']) {
      await page.getByRole('tab', { name: onglet }).click();
      await pasDeDebordement(page);
    }
  }

  // 8. Rechargement : les données sont toujours là.
  await page.reload();
  await aller(page, 'Opérations');
  const liste = page.getByRole('list').filter({ has: page.locator('.operation') });
  await expect(liste.getByText('Ventes du jour', { exact: true })).toBeVisible();
  await expect(liste.locator('.operation-libelle', { hasText: 'Achat de médicaments' })).toBeVisible();
  await expect(liste.getByText('Loyer de mars')).toBeVisible();

  // 9. Hors ligne : nouvelle saisie acceptée et visible.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await context.setOffline(true);
  try {
    await aller(page, 'Saisir');
    await page.getByRole('button', { name: 'Dépense / charge' }).click();
    await page.getByLabel('Libellé', { exact: true }).fill('Facture hors ligne');
    await page.getByLabel('Montant total (FCFA)').fill('12000');
    await page.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(page.getByRole('status')).toHaveText('Opération enregistrée');
    await aller(page, 'Opérations');
    await expect(page.getByText('Facture hors ligne')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
