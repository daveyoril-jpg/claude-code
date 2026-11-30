import * as XLSX from 'xlsx';
import { describe, expect, it } from 'vitest';
import { ErreurSaisie } from '../domain/ecritures';
import { parametresParDefaut } from '../domain/parametres';
import { planComptableParDefaut } from '../domain/plan-comptable';
import type { Ecriture, LigneEcriture, Parametres } from '../domain/types';
import { assemblerEtats, AVERTISSEMENT, type DonneesEtats } from '../etats/assembler';
import { bilan } from '../etats/bilan';
import { compteResultat, controleResultat } from '../etats/compte-resultat';
import { notes } from '../etats/notes';
import { etatRecettesDepenses } from '../etats/smt';
import { tft } from '../etats/tft';
import { exporterEtatsExcel } from './etats-excel';
import { lignesEntete, PROVISOIRE } from './etats-tableaux';
import { exporterEtatsPdf } from './etats-pdf';

const ex2026 = { debut: '2026-01-01', fin: '2026-12-31' };
const comptes = planComptableParDefaut();

const D = (compte: string, m: number): LigneEcriture => ({ compte, debit: m, credit: 0 });
const C = (compte: string, m: number): LigneEcriture => ({ compte, debit: 0, credit: m });
const ecr = (id: string, date: string, lignes: LigneEcriture[], journal: Ecriture['journal'] = 'OD'): Ecriture =>
  ({ id, operationId: null, journal, date, libelle: id, lignes });

const livre: Ecriture[] = [
  ecr('ouverture', '2026-01-01', [D('31', 2_000_000), D('571', 500_000), D('521', 1_000_000), C('104', 3_500_000)], 'AN'),
  ecr('vente', '2026-03-10', [D('571', 1_000_000), C('70111', 1_000_000)], 'VT'),
  ecr('achat', '2026-04-01', [D('60111', 600_000), C('571', 600_000)], 'AC'),
  ecr('loyer', '2026-05-01', [D('6222', 100_000), C('571', 100_000)], 'CA'),
  ecr('materiel', '2026-05-02', [D('2441', 300_000), C('521', 300_000)], 'BQ'),
  ecr('vente-credit', '2026-11-01', [D('411', 200_000), C('70111', 200_000)], 'VT'),
];

const parametres = (p: Partial<Parametres> = {}): Parametres => ({
  ...parametresParDefaut(2026),
  identite: {
    raisonSociale: 'Pharmacie de la Lolo', nif: '202601234A', rccm: 'GA-LBV-2026-A-0042',
    adresse: 'Quartier Mitendi', ville: 'Lastoursville', exploitant: 'Dr Nzamba',
  },
  ...p,
});

const normal = (p?: Partial<Parametres>) => assemblerEtats(livre, comptes, [], parametres(p), ex2026, 'normal');
const smt = () => assemblerEtats(livre, comptes, [], parametres(), ex2026, 'SMT');

const feuilles = (buf: ArrayBuffer) => {
  const wb = XLSX.read(buf, { type: 'array' });
  return {
    noms: wb.SheetNames,
    lignes: (nom: string) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nom], { header: 1, defval: null }),
  };
};
const ligne = (lignes: unknown[][], code: string) => lignes.find((l) => l[0] === code)!;

/** Texte d'un PDF non compressé : octets décodés en WinAnsi (encodage des polices standard de jsPDF). */
async function textePdf(blob: Blob): Promise<string> {
  const octets = new Uint8Array(await blob.arrayBuffer());
  return new TextDecoder('windows-1252').decode(octets);
}

/** Textes (`x y Td (texte) Tj`) de chaque page d'un PDF non compressé ; y en points depuis le bas de la page. */
function textesParPage(texte: string): { y: number; texte: string }[][] {
  return texte.split('endstream').map((flux) =>
    [...flux.matchAll(/[\d.]+ ([\d.]+) Td\n\((.*)\) Tj/g)].map((m) => ({ y: Number(m[1]), texte: m[2] })))
    .filter((textes) => textes.length > 0);
}

const enEchec = (d: DonneesEtats): DonneesEtats => ({
  ...d,
  controles: [
    ...d.controles,
    { libelle: 'Total actif = Total passif', ok: false, ecart: 1000 },
    { libelle: 'Trésorerie début + recettes − dépenses = trésorerie fin', ok: false, ecart: -250 },
  ],
});

describe('assemblerEtats', () => {
  it('avertissement des Global Constraints', () => {
    expect(AVERTISSEMENT).toBe('Document préparé avec Officine OHADA — à faire vérifier par un professionnel avant tout dépôt.');
  });

  it('système normal : bilan, compte de résultat, TFT, notes et tous leurs contrôles', () => {
    const d = normal();
    const b = bilan(livre, comptes, ex2026);
    const cr = compteResultat(livre, comptes, ex2026, undefined, []);
    const flux = tft(livre, comptes, [], ex2026, undefined, []);
    const n = notes(livre, comptes, [], ex2026);
    expect(d.systeme).toBe('normal');
    expect(d.identite.raisonSociale).toBe('Pharmacie de la Lolo');
    expect(d.exercice).toEqual(ex2026);
    expect(d.bilan).toEqual(b);
    expect(d.compteResultat).toEqual(cr);
    expect(d.tft).toEqual(flux);
    expect(d.notes).toEqual(n);
    expect(d.smt).toBeUndefined();
    expect(d.controles).toEqual([
      ...b.controles, ...cr.controles, controleResultat(b, cr), ...flux.controles, ...n.flatMap((x) => x.controles),
    ]);
    expect(d.controles.every((c) => c.ok)).toBe(true);
  });

  it('transmet les exercices clôturés et les chiffres N-1 saisis', () => {
    const xi = (d: DonneesEtats) => d.compteResultat!.lignes.find((l) => l.code === 'XI')!.netN1;
    expect(xi(normal())).toBeNull();
    expect(xi(normal({ exercicesClotures: ['2025'] }))).toBe(0);
    const saisi = assemblerEtats(livre, comptes, [], parametres(), ex2026, 'normal', { TA: 900_000 });
    expect(saisi.compteResultat!.lignes.find((l) => l.code === 'TA')!.netN1).toBe(900_000);
  });

  it('cloture : vrai seulement pour un exercice clôturé', () => {
    expect(normal().cloture).toBe(false);
    expect(smt().cloture).toBe(false);
    expect(normal({ exercicesClotures: ['2026'] }).cloture).toBe(true);
    expect(normal({ exercicesClotures: ['2025'] }).cloture).toBe(false);
  });

  it('système minimal : état des recettes et dépenses et son contrôle', () => {
    const d = smt();
    const e = etatRecettesDepenses(livre, comptes, ex2026);
    expect(d.smt).toEqual(e);
    expect(d.bilan).toBeUndefined();
    expect(d.compteResultat).toBeUndefined();
    expect(d.tft).toBeUndefined();
    expect(d.notes).toBeUndefined();
    expect(d.controles).toEqual(e.controles);
  });
});

describe('contrôle réellement en échec', () => {
  // Une charge reprise dans les à-nouveaux entre au bilan (CJ) mais pas au compte de résultat (XI).
  const faux = [...livre, ecr('an-charge', '2026-01-01', [D('6222', 100_000), C('571', 100_000)], 'AN')];
  const d = assemblerEtats(faux, comptes, [], parametres(), ex2026, 'normal');
  const message = 'Contrôle en échec : Résultat du bilan = résultat du compte de résultat (écart -100\u00a0000\u00a0FCFA)';

  it('le contrôle CJ = XI échoue', () => {
    expect(d.controles.find((c) => c.libelle === 'Résultat du bilan = résultat du compte de résultat'))
      .toEqual({ libelle: 'Résultat du bilan = résultat du compte de résultat', ok: false, ecart: -100_000 });
  });

  it('les deux exports refusent avec le message de l’écart', async () => {
    expect(() => exporterEtatsExcel(d)).toThrow(ErreurSaisie);
    expect(() => exporterEtatsExcel(d)).toThrow(message);
    await expect(exporterEtatsPdf(d)).rejects.toThrow(ErreurSaisie);
    await expect(exporterEtatsPdf(d)).rejects.toThrow(message);
  });
});

describe('exporterEtatsExcel', () => {
  it('système normal : une feuille par état et la feuille des contrôles, montants numériques', () => {
    const d = normal();
    const f = feuilles(exporterEtatsExcel(d));
    expect(f.noms).toEqual(['Bilan actif', 'Bilan passif', 'Compte de résultat', 'TFT', 'Notes', 'Contrôles']);

    const actif = f.lignes('Bilan actif');
    expect(actif.flat()).toContain('Pharmacie de la Lolo');
    expect(actif.flat()).toContain(AVERTISSEMENT);
    expect(actif.find((l) => l[0] === 'Réf.')).toEqual(['Réf.', 'Libellé', 'Brut', 'Amort.-Dépréc.', 'Net N', 'Net N-1']);
    for (const l of d.bilan!.actif) {
      expect(ligne(actif, l.code)).toEqual([l.code, l.libelle, l.brut ?? null, l.amort ?? null, l.net, l.netN1 ?? '—']);
    }
    const bz = ligne(actif, 'BZ');
    expect(typeof bz[4]).toBe('number');
    expect(bz[4]).toBe(d.bilan!.passif.find((l) => l.code === 'DZ')!.net);

    const passif = f.lignes('Bilan passif');
    expect(passif.find((l) => l[0] === 'Réf.')).toEqual(['Réf.', 'Libellé', 'N', 'N-1']);
    for (const l of d.bilan!.passif) expect(ligne(passif, l.code)).toEqual([l.code, l.libelle, l.net, l.netN1 ?? '—']);

    const cr = f.lignes('Compte de résultat');
    for (const l of d.compteResultat!.lignes) expect(ligne(cr, l.code)).toEqual([l.code, l.libelle, l.net, l.netN1 ?? '—']);
    // N-1 inconnu : « — » (texte), pas une cellule vide.
    expect(ligne(cr, 'XI')[3]).toBe('—');
    expect(ligne(cr, 'XI')[2]).toBe(500_000);

    const flux = f.lignes('TFT');
    for (const l of d.tft!.lignes) expect(ligne(flux, l.code)).toEqual([l.code, l.libelle, l.net, l.netN1 ?? '—']);

    const n = f.lignes('Notes');
    for (const note of d.notes!) {
      expect(n.flat()).toContain(`Note ${note.numero} — ${note.titre}`);
      // Lignes relues sans les cellules vides de fin (la feuille a la largeur de la note la plus large).
      for (const l of note.lignes) expect(n.map((r) => r.slice(0, l.length))).toContainEqual(l);
    }

    const c = f.lignes('Contrôles');
    for (const ctl of d.controles) expect(c).toContainEqual([ctl.libelle, 'OK', ctl.ecart]);
  });

  it('N-1 connu : montant numérique', () => {
    const d = normal({ exercicesClotures: ['2025'] });
    const cr = feuilles(exporterEtatsExcel(d)).lignes('Compte de résultat');
    expect(ligne(cr, 'XI')[3]).toBe(0);
  });

  it('exercice non clôturé : chaque feuille porte la mention « États provisoires »', () => {
    expect(PROVISOIRE).toBe('États provisoires — exercice non clôturé : stock final et amortissements non comptabilisés');
    for (const d of [normal(), smt()]) {
      const f = feuilles(exporterEtatsExcel(d));
      for (const nom of f.noms) expect(f.lignes(nom).flat()).toContain(PROVISOIRE);
    }
    const clos = feuilles(exporterEtatsExcel(normal({ exercicesClotures: ['2026'] })));
    for (const nom of clos.noms) expect(clos.lignes(nom).flat()).not.toContain(PROVISOIRE);
  });

  it('en-tête : mention provisoire avant l’unité monétaire, absente une fois l’exercice clôturé', () => {
    const entete = lignesEntete(normal());
    expect(entete.slice(-2)).toEqual([PROVISOIRE, 'Montants en FCFA']);
    expect(lignesEntete(normal({ exercicesClotures: ['2026'] }))).not.toContain(PROVISOIRE);
  });

  it('système minimal : recettes et dépenses, puis contrôles', () => {
    const d = smt();
    const f = feuilles(exporterEtatsExcel(d));
    expect(f.noms).toEqual(['Recettes et dépenses', 'Contrôles']);
    const r = f.lignes('Recettes et dépenses');
    const e = d.smt!;
    for (const l of [...e.recettes, ...e.depenses]) expect(r).toContainEqual([l.libelle, l.montant]);
    expect(r).toContainEqual(['Trésorerie en début d’exercice', e.tresorerieDebut]);
    expect(r).toContainEqual(['Total des recettes', e.totalRecettes]);
    expect(r).toContainEqual(['Total des dépenses', e.totalDepenses]);
    expect(r).toContainEqual(['Excédent (ou insuffisance) des recettes sur les dépenses', e.resultat]);
    expect(r).toContainEqual(['Trésorerie en fin d’exercice', e.tresorerieFin]);
  });

  it('refuse l’export quand un contrôle est en échec, avec chaque écart', () => {
    expect(() => exporterEtatsExcel(enEchec(normal()))).toThrow(ErreurSaisie);
    expect(() => exporterEtatsExcel(enEchec(normal()))).toThrow(
      'Contrôle en échec : Total actif = Total passif (écart 1 000 FCFA)\n'
      + 'Contrôle en échec : Trésorerie début + recettes − dépenses = trésorerie fin (écart -250 FCFA)',
    );
  });
});

describe('exporterEtatsPdf', () => {
  it('produit un PDF portant l’identité, les montants et l’avertissement', async () => {
    const d = normal();
    const blob = await exporterEtatsPdf(d);
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(0);
    const texte = await textePdf(blob);
    expect(texte.startsWith('%PDF-')).toBe(true);
    expect(texte).toContain('Pharmacie de la Lolo');
    expect(texte).toContain('NIF : 202601234A');
    expect(texte).toContain('RCCM : GA-LBV-2026-A-0042');
    expect(texte).toContain('Exercice du 01/01/2026 au 31/12/2026');
    expect(texte).toContain('Système normal');
    expect(texte).toContain('Montants en FCFA');
    expect(texte).toContain(AVERTISSEMENT);
    for (const titre of ['Bilan — Actif', 'Bilan — Passif', 'Compte de résultat', 'Tableau des flux de trésorerie', 'Notes annexes']) {
      expect(texte).toContain(titre);
    }
    // Montants sans « FCFA » dans les tableaux ; N-1 inconnu affiché « — ».
    expect(texte).toContain('(500 000)');
    expect(texte).toContain('(—)');
    // En-tête et pied de page sur chaque page.
    const pages = Number(/\/Count (\d+)/.exec(texte)![1]);
    expect(pages).toBeGreaterThan(1);
    expect(texte.split('Pharmacie de la Lolo').length - 1).toBe(pages);
    expect(texte.split(AVERTISSEMENT).length - 1).toBe(pages);
    expect(texte).toContain(`Page ${pages} / ${pages}`);
  });

  it('découpe une longue raison sociale et place les tableaux sous l’en-tête sur chaque page', async () => {
    const raisonSociale = 'Pharmacie Officine Centrale Mitendi Lastoursville Ogooue-Lolo Distribution Grossiste '
      + 'Parapharmacie Orthopedie Analyses Vaccinations Conseils Dermocosmetique Herboristerie';
    expect(raisonSociale.length).toBeGreaterThanOrEqual(150);
    const d = normal({
      identite: { ...parametres().identite, raisonSociale, adresse: 'Quartier Mitendi, '.repeat(8) + 'BP 12' },
    });
    const texte = await textePdf(await exporterEtatsPdf(d));
    for (const mot of raisonSociale.split(' ')) expect(texte).toContain(mot);
    const pages = textesParPage(texte);
    expect(pages.length).toBe(Number(/\/Count (\d+)/.exec(texte)![1]));
    for (const textes of pages) {
      // Dernière ligne de l'en-tête, puis tout le reste (hors pied de page) au moins une ligne plus bas.
      const basEntete = textes.find((t) => t.texte === 'Montants en FCFA')!.y;
      const enTete = new Set(['Montants en FCFA']);
      const corps = textes.filter((t) => t.y < basEntete && !enTete.has(t.texte) && !t.texte.startsWith('Page ')
        && t.texte !== AVERTISSEMENT);
      expect(corps.length).toBeGreaterThan(0);
      for (const t of corps) expect(t.y).toBeLessThan(basEntete - 8);
      // Plus de deux lignes de raison sociale : en-tête plus haut que l'ancien en-tête fixe.
      expect(textes.filter((t) => raisonSociale.includes(t.texte) && t.texte.length > 10).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('mention « États provisoires » pour un exercice non clôturé seulement', async () => {
    const provisoire = await textePdf(await exporterEtatsPdf(normal()));
    const pages = Number(/\/Count (\d+)/.exec(provisoire)![1]);
    // Découpée à la largeur imprimable : on cherche son début, présent sur chaque page.
    expect(provisoire.split('États provisoires — exercice non clôturé').length - 1).toBe(pages);
    const clos = await textePdf(await exporterEtatsPdf(normal({ exercicesClotures: ['2026'] })));
    expect(clos).not.toContain('États provisoires');
  });

  it('système minimal : état des recettes et dépenses', async () => {
    const texte = await textePdf(await exporterEtatsPdf(smt()));
    expect(texte).toContain('État des recettes et des dépenses');
    expect(texte).toContain('Système minimal de trésorerie');
    expect(texte).toContain(AVERTISSEMENT);
  });

  it('refuse l’export quand un contrôle est en échec', async () => {
    await expect(exporterEtatsPdf(enEchec(normal()))).rejects.toThrow(
      'Contrôle en échec : Total actif = Total passif (écart 1 000 FCFA)',
    );
  });
});
