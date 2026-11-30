import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function ouvrir(page: Page, chemin: string, titre: string) {
  await page.evaluate((c) => { window.location.hash = c; }, chemin);
  await expect(page.getByRole('heading', { level: 1, name: titre })).toBeVisible();
}

async function pasDeDebordement(page: Page) {
  const largeur = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(largeur).toBeLessThanOrEqual(360);
}

async function saisir(page: Page, bouton: string, date: string, remplir: () => Promise<void>) {
  await page.getByRole('button', { name: bouton, exact: true }).click();
  await page.getByLabel('Date', { exact: true }).fill(date);
  await remplir();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
}

test('exercice complet : ouverture, saisies, immobilisation, clôture, états, exports, période refusée', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile';
  const annee = new Date().getFullYear();
  const controle = async () => { if (mobile) await pasDeDebordement(page); };
  page.on('dialog', (d) => { void d.accept(); });

  // 1. Bilan d'ouverture : caisse 300 000, stock 2 000 000, fournisseur 800 000.
  await page.goto('/#/ouverture');
  await expect(page.getByRole('heading', { level: 1, name: 'Ouverture' })).toBeVisible();
  const lignes: [string, string, 'debit' | 'credit'][] = [
    ['571', '300000', 'debit'],
    ['31', '2000000', 'debit'],
    ['401', '800000', 'credit'],
  ];
  for (const [i, [compte, montant, sens]] of lignes.entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Ajouter une ligne' }).click();
    await page.getByLabel(`Compte ${i + 1}`).selectOption(compte);
    await page.getByLabel(`Montant ${i + 1}`).fill(montant);
    await page.getByLabel(`Sens ${i + 1}`).selectOption(sens);
  }
  await page.getByRole('button', { name: "Enregistrer le bilan d'ouverture" }).click();
  await expect(page.getByRole('status')).toContainText("Écart porté au compte de l'exploitant");

  // 2. Vente, achat à crédit, dépense : toutes datées dans l'exercice.
  await ouvrir(page, '/saisir', 'Saisir');
  await saisir(page, 'Ventes du jour', `${annee}-03-10`, async () => {
    await page.getByLabel('Montant total (FCFA)').fill('900000');
  });
  await expect(page.getByRole('status')).toHaveText('Opération enregistrée');
  await saisir(page, 'Achat', `${annee}-04-12`, async () => {
    await page.getByLabel('Montant total (FCFA)').fill('400000');
    await page.getByLabel('À crédit').check();
    await page.getByLabel('Fournisseur (obligatoire)').fill('Grossiste Santé');
  });
  await expect(page.getByRole('status')).toHaveText('Opération enregistrée');
  await saisir(page, 'Dépense / charge', `${annee}-05-20`, async () => {
    await page.getByLabel('Libellé', { exact: true }).fill('Électricité');
    await page.getByLabel('Montant total (FCFA)').fill('50000');
  });
  await expect(page.getByRole('status')).toHaveText('Opération enregistrée');
  await controle();

  // 3. Immobilisation acquise en juillet.
  await ouvrir(page, '/immobilisations', 'Immobilisations');
  await page.getByLabel('Libellé', { exact: true }).fill('Réfrigérateur pharmacie');
  await page.getByLabel("Compte d'immobilisation").fill('244');
  await page.getByLabel("Date d'acquisition").fill(`${annee}-07-01`);
  await page.getByLabel("Valeur d'origine (FCFA)").fill('240000');
  await page.getByLabel('Durée (années)').fill('4');
  await page.getByLabel('Acquis cette année').check();
  await page.getByRole('radio', { name: 'Espèces' }).check();
  await page.getByRole('button', { name: 'Enregistrer le bien' }).click();
  await expect(page.getByRole('cell', { name: 'Réfrigérateur pharmacie', exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await controle();

  // 4. Clôture avec stock final.
  await ouvrir(page, '/cloture', 'Clôture');
  await expect(page.getByText('Étape 1 sur 4')).toBeVisible();
  await controle();
  await page.getByRole('button', { name: 'Suivant' }).click();
  await page.getByLabel(/^Stock au /).fill('1700000');
  await page.getByRole('button', { name: 'Suivant' }).click();
  await expect(page.getByText('Étape 3 sur 4')).toBeVisible();
  await expect(page.getByTestId('resultat-apres')).toBeVisible();
  await controle();
  await page.getByRole('button', { name: 'Suivant' }).click();
  await controle();
  await page.getByRole('button', { name: "Clôturer l'exercice" }).click();
  await expect(page.getByRole('status')).toHaveText(`Exercice ${annee} clôturé`);

  // 5. États de l'exercice clôturé (proposé par défaut : l'exercice suivant est sans mouvement), non
  // provisoires : contrôles verts, exports PDF et Excel.
  await ouvrir(page, '/etats', 'États financiers');
  await expect(page.getByRole('combobox', { name: 'Exercice' })).toHaveValue(String(annee));
  await expect(page.getByText(/^États provisoires/)).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Système' }).selectOption('normal');
  const bloc = page.getByRole('region', { name: 'Contrôles' });
  await expect(bloc.locator('li.ok').first()).toBeVisible();
  expect(await bloc.locator('li.ok').count()).toBeGreaterThanOrEqual(3);
  await expect(bloc.locator('li.echec')).toHaveCount(0);
  for (const onglet of ['Bilan', 'Compte de résultat', 'TFT', 'Notes']) {
    await page.getByRole('tab', { name: onglet }).click();
    await controle();
  }
  const [pdf] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Exporter en PDF' }).click(),
  ]);
  expect(pdf.suggestedFilename()).toBe(`comptes-annuels-${annee}.pdf`);
  const octetsPdf = await readFile(await pdf.path());
  expect(octetsPdf.subarray(0, 4).toString()).toBe('%PDF');
  const [xlsx] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Exporter en Excel' }).click(),
  ]);
  expect(xlsx.suggestedFilename()).toBe(`comptes-annuels-${annee}.xlsx`);
  const octetsXlsx = await readFile(await xlsx.path());
  expect(octetsXlsx.subarray(0, 2).toString()).toBe('PK');
  await expect(page.getByRole('alert')).toHaveCount(0);

  // 6. Opération datée dans l'exercice clôturé : refusée.
  await ouvrir(page, '/saisir', 'Saisir');
  await saisir(page, 'Dépense / charge', `${annee}-06-15`, async () => {
    await page.getByLabel('Libellé', { exact: true }).fill('Dépense tardive');
    await page.getByLabel('Montant total (FCFA)').fill('1000');
  });
  await expect(page.getByRole('alert')).toContainText('période clôturée');

  // 7. Largeur du registre des immobilisations après clôture.
  await ouvrir(page, '/immobilisations', 'Immobilisations');
  await controle();
});
