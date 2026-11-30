/**
 * Rubriques officielles des états financiers SYSCOHADA révisé (AUDCIF 2017, système normal) :
 * bilan actif (AD…BZ), bilan passif (CA…DZ), compte de résultat (TA…XI) et, à part, tableau des flux de
 * trésorerie (ZA…ZH, `RUBRIQUES_TFT`), dans l'ordre d'affichage.
 *
 * Une rubrique est alimentée soit par des règles de comptes (`regles`), soit par une formule
 * (`formule` : somme signée d'autres rubriques du même état — totaux et soldes intermédiaires).
 * Le choix d'une formule signée plutôt qu'une liste `sousTotal` + `signe` permet d'écrire
 * directement XA = TA − RA − RB, XF = TK + TL + TM − RM − RN, etc.
 *
 * Correspondance comptes → rubrique (voir `classer`) : pour un compte, parmi les règles du même côté
 * (bilan pour les classes 1 à 5, résultat pour les classes 6 à 8) dont le préfixe correspond, qui ne
 * l'excluent pas et dont le sens est compatible avec le solde, on retient le préfixe le plus long.
 */

export type Etat = 'actif' | 'passif' | 'resultat' | 'tft';

export interface RegleCompte {
  prefixe: string;
  /** Préfixes exclus de la règle. */
  exclure?: string[];
  /**
   * `debiteur` : seulement si le compte est débiteur ; `crediteur` : seulement s'il est créditeur ;
   * `solde` : le solde net quel que soit son signe (débit − crédit à l'actif et pour les charges,
   * crédit − débit au passif et pour les produits).
   */
  sens: 'debiteur' | 'crediteur' | 'solde';
  /** Alimente la colonne « Amort./Dépréc. » de la rubrique d'actif (montant = crédit − débit). */
  amortissement?: boolean;
}

export interface Rubrique {
  code: string;
  libelle: string;
  etat: Etat;
  regles: RegleCompte[];
  /** Total ou solde intermédiaire : somme des rubriques citées, chacune multipliée par `signe`. */
  formule?: { code: string; signe: 1 | -1 }[];
}

const solde = (...prefixes: string[]): RegleCompte[] => prefixes.map((prefixe) => ({ prefixe, sens: 'solde' }));
const debiteur = (...prefixes: string[]): RegleCompte[] => prefixes.map((prefixe) => ({ prefixe, sens: 'debiteur' }));
const crediteur = (...prefixes: string[]): RegleCompte[] => prefixes.map((prefixe) => ({ prefixe, sens: 'crediteur' }));
/** Comptes d'amortissement (28x) et de dépréciation (29x) des immobilisations de préfixes `2…`. */
const amortImmo = (...prefixes: string[]): RegleCompte[] =>
  prefixes.flatMap((p) => ['28', '29'].map((c) => ({ prefixe: c + p.slice(1), sens: 'solde' as const, amortissement: true })));
const deprec = (...prefixes: string[]): RegleCompte[] =>
  prefixes.map((prefixe) => ({ prefixe, sens: 'solde' as const, amortissement: true }));
const immo = (...prefixes: string[]): RegleCompte[] => [...solde(...prefixes), ...amortImmo(...prefixes)];

const somme = (...codes: string[]) => codes.map((code) => ({ code, signe: 1 as const }));
const moins = (...codes: string[]) => codes.map((code) => ({ code, signe: -1 as const }));

const r = (etat: Etat) => (code: string, libelle: string, regles: RegleCompte[]): Rubrique => ({ code, libelle, etat, regles });
const t = (etat: Etat) => (code: string, libelle: string, formule: Rubrique['formule']): Rubrique =>
  ({ code, libelle, etat, regles: [], formule });

const a = r('actif');
const ta = t('actif');
const p = r('passif');
const tp = t('passif');
const c = r('resultat');
const tc = t('resultat');

const ACTIF: Rubrique[] = [
  ta('AD', 'Immobilisations incorporelles', somme('AE', 'AF', 'AG', 'AH')),
  a('AE', 'Frais de développement et de prospection', immo('211', '2181')),
  a('AF', 'Brevets, licences, logiciels et droits similaires', immo('212', '213', '214')),
  a('AG', 'Fonds commercial et droit au bail', immo('215', '216')),
  a('AH', 'Autres immobilisations incorporelles', immo('217', '218', '219')),
  ta('AI', 'Immobilisations corporelles', somme('AJ', 'AK', 'AL', 'AM', 'AN')),
  a('AJ', 'Terrains', immo('22')),
  a('AK', 'Bâtiments', immo('231', '232', '233', '237', '2391')),
  a('AL', 'Aménagements, agencements et installations', immo('234', '235', '238', '239')),
  a('AM', 'Matériel, mobilier et actifs biologiques', [
    { prefixe: '24', sens: 'solde', exclure: ['245', '2495'] }, ...amortImmo('24')]),
  a('AN', 'Matériel de transport', immo('245', '2495')),
  a('AP', 'Avances et acomptes versés sur immobilisations', immo('251', '252')),
  ta('AQ', 'Immobilisations financières', somme('AR', 'AS')),
  a('AR', 'Titres de participation', immo('26')),
  a('AS', 'Autres immobilisations financières', immo('27')),
  ta('AZ', 'TOTAL ACTIF IMMOBILISÉ', somme('AD', 'AI', 'AP', 'AQ')),
  a('BA', 'Actif circulant HAO', [...debiteur('48'), ...deprec('498')]),
  a('BB', 'Stocks et encours', [...solde('31', '32', '33', '34', '35', '36', '37', '38'), ...deprec('39')]),
  ta('BG', 'Créances et emplois assimilés', somme('BH', 'BI', 'BJ')),
  a('BH', 'Fournisseurs, avances versées', [...debiteur('40'), ...deprec('490')]),
  a('BI', 'Clients', [...debiteur('41'), ...deprec('491')]),
  a('BJ', 'Autres créances', [
    ...debiteur('185', '186', '187', '188', '42', '43', '44', '45', '46'),
    { prefixe: '47', sens: 'debiteur', exclure: ['478'] },
    ...deprec('49')]),
  ta('BK', 'TOTAL ACTIF CIRCULANT', somme('BA', 'BB', 'BG')),
  a('BQ', 'Titres de placement', [...debiteur('50'), ...deprec('590')]),
  a('BR', 'Valeurs à encaisser', [...debiteur('51'), ...deprec('591')]),
  a('BS', 'Banques, chèques postaux, caisse et assimilés', [
    ...debiteur('52', '53', '54', '55', '56', '57', '58'), ...deprec('59')]),
  ta('BT', 'TOTAL TRÉSORERIE-ACTIF', somme('BQ', 'BR', 'BS')),
  a('BU', 'Écart de conversion-Actif', solde('478')),
  ta('BZ', 'TOTAL GÉNÉRAL', somme('AZ', 'BK', 'BT', 'BU')),
];

const PASSIF: Rubrique[] = [
  p('CA', 'Capital', solde('101', '102', '103', '104')),
  p('CB', 'Apporteurs capital non appelé (−)', solde('109')),
  p('CD', 'Primes liées au capital social', solde('105')),
  p('CE', 'Écarts de réévaluation', solde('106')),
  p('CF', 'Réserves indisponibles', solde('111', '112', '113')),
  p('CG', 'Réserves libres', solde('118')),
  p('CH', 'Report à nouveau (+ ou −)', solde('12')),
  p('CJ', "Résultat net de l'exercice (bénéfice + ou perte −)", solde('13')),
  p('CL', "Subventions d'investissement", solde('14')),
  p('CM', 'Provisions réglementées', solde('15')),
  tp('CP', 'TOTAL CAPITAUX PROPRES ET RESSOURCES ASSIMILÉES',
    somme('CA', 'CB', 'CD', 'CE', 'CF', 'CG', 'CH', 'CJ', 'CL', 'CM')),
  p('DA', 'Emprunts et dettes financières diverses', solde('16', '181', '182', '183', '184')),
  p('DB', 'Dettes de location-acquisition', solde('17')),
  p('DC', 'Provisions pour risques et charges', solde('19')),
  tp('DD', 'TOTAL DETTES FINANCIÈRES ET RESSOURCES ASSIMILÉES', somme('DA', 'DB', 'DC')),
  tp('DF', 'TOTAL RESSOURCES STABLES', somme('CP', 'DD')),
  p('DH', 'Dettes circulantes HAO', [...crediteur('48'), ...solde('4998')]),
  p('DI', 'Clients, avances reçues', crediteur('41')),
  p('DJ', "Fournisseurs d'exploitation", crediteur('40')),
  p('DK', 'Dettes fiscales et sociales', crediteur('42', '43', '44')),
  p('DM', 'Autres dettes', [
    ...crediteur('185', '186', '187', '188', '45', '46'),
    { prefixe: '47', sens: 'crediteur', exclure: ['479'] }]),
  p('DN', 'Provisions pour risques à court terme', solde('499', '599')),
  tp('DP', 'TOTAL PASSIF CIRCULANT', somme('DH', 'DI', 'DJ', 'DK', 'DM', 'DN')),
  p('DQ', "Banques, crédits d'escompte", crediteur('564', '565')),
  p('DR', 'Banques, établissements financiers et crédits de trésorerie',
    crediteur('50', '51', '52', '53', '54', '55', '56', '57', '58')),
  tp('DT', 'TOTAL TRÉSORERIE-PASSIF', somme('DQ', 'DR')),
  p('DV', 'Écart de conversion-Passif', solde('479')),
  tp('DZ', 'TOTAL GÉNÉRAL', somme('DF', 'DP', 'DT', 'DV')),
];

const RESULTAT: Rubrique[] = [
  c('TA', 'Ventes de marchandises', solde('701', '709', '7091')),
  c('RA', 'Achats de marchandises', solde('601', '609', '6091')),
  c('RB', 'Variation de stocks de marchandises', solde('6031')),
  tc('XA', 'MARGE COMMERCIALE', [...somme('TA'), ...moins('RA', 'RB')]),
  c('TB', 'Ventes de produits fabriqués', solde('702', '703', '704', '7092', '7093', '7094')),
  c('TC', 'Travaux, services vendus', solde('705', '706', '7095', '7096')),
  c('TD', 'Produits accessoires', solde('707', '7097')),
  tc('XB', "CHIFFRE D'AFFAIRES", somme('TA', 'TB', 'TC', 'TD')),
  c('TE', 'Production stockée (ou déstockage)', solde('73')),
  c('TF', 'Production immobilisée', solde('72')),
  c('TG', "Subventions d'exploitation", solde('71')),
  c('TH', 'Autres produits', solde('75')),
  c('TI', "Transferts de charges d'exploitation", solde('781')),
  c('RC', 'Achats de matières premières et fournitures liées', solde('602', '6092')),
  c('RD', 'Variation de stocks de matières premières et fournitures liées', solde('6032')),
  c('RE', 'Autres achats', solde('604', '605', '608', '6093', '6094', '6095', '6098')),
  c('RF', "Variation de stocks d'autres approvisionnements", solde('6033')),
  c('RG', 'Transports', solde('61')),
  c('RH', 'Services extérieurs', solde('62', '63')),
  c('RI', 'Impôts et taxes', solde('64')),
  c('RJ', 'Autres charges', solde('65')),
  tc('XC', 'VALEUR AJOUTÉE', [
    ...somme('XA', 'TB', 'TC', 'TD', 'TE', 'TF', 'TG', 'TH', 'TI'),
    ...moins('RC', 'RD', 'RE', 'RF', 'RG', 'RH', 'RI', 'RJ')]),
  c('RK', 'Charges de personnel', solde('66')),
  tc('XD', "EXCÉDENT BRUT D'EXPLOITATION", [...somme('XC'), ...moins('RK')]),
  c('TJ', "Reprises d'amortissements, provisions et dépréciations", solde('791', '798', '799')),
  c('RL', 'Dotations aux amortissements, aux provisions et dépréciations', solde('681', '691')),
  tc('XE', "RÉSULTAT D'EXPLOITATION", [...somme('XD', 'TJ'), ...moins('RL')]),
  c('TK', 'Revenus financiers et assimilés', solde('77')),
  c('TL', 'Reprises de provisions et dépréciations financières', solde('797')),
  c('TM', 'Transferts de charges financières', solde('787')),
  c('RM', 'Frais financiers et charges assimilées', solde('67')),
  c('RN', 'Dotations aux provisions et aux dépréciations financières', solde('687', '697')),
  tc('XF', 'RÉSULTAT FINANCIER', [...somme('TK', 'TL', 'TM'), ...moins('RM', 'RN')]),
  tc('XG', 'RÉSULTAT DES ACTIVITÉS ORDINAIRES', somme('XE', 'XF')),
  c('TN', "Produits des cessions d'immobilisations", solde('82')),
  c('TO', 'Autres produits HAO', solde('84', '86', '88')),
  c('RO', "Valeurs comptables des cessions d'immobilisations", solde('81')),
  c('RP', 'Autres charges HAO', solde('83', '85')),
  tc('XH', 'RÉSULTAT HORS ACTIVITÉS ORDINAIRES', [...somme('TN', 'TO'), ...moins('RO', 'RP')]),
  c('RQ', 'Participation des travailleurs', solde('87')),
  c('RS', 'Impôts sur le résultat', solde('89')),
  tc('XI', 'RÉSULTAT NET', [...somme('XG', 'XH'), ...moins('RQ', 'RS')]),
];

/** Toutes les rubriques, dans l'ordre officiel d'affichage : actif, passif, compte de résultat. */
export const RUBRIQUES: Rubrique[] = [...ACTIF, ...PASSIF, ...RESULTAT];

/** Produits : codes T* ; montant = crédit − débit. Les autres rubriques de résultat sont des charges. */
export const estProduit = (r: Rubrique): boolean => r.etat === 'resultat' && r.code.startsWith('T');

const f = r('tft');
const tf = t('tft');

/**
 * Tableau des flux de trésorerie (ZA…ZH). Les lignes de flux (FA…FQ) n'ont pas de règle de comptes : `tft`
 * les calcule (variations du bilan, mouvements de l'exercice). Montants positifs, le sens est porté par la
 * formule du total : une augmentation d'actif (FB, FC, FD) ou un décaissement (FF…FH, FM, FN, FQ) diminue la
 * trésorerie. Hors `RUBRIQUES` : la classification de la balance ne les concerne pas.
 */
export const RUBRIQUES_TFT: Rubrique[] = [
  f('ZA', 'Trésorerie nette au 1er janvier (trésorerie actif − trésorerie passif d’ouverture)', []),
  f('FA', 'Capacité d’autofinancement globale (CAFG)', []),
  f('FB', '− Actif circulant HAO', []),
  f('FC', '− Variation des stocks', []),
  f('FD', '− Variation des créances', []),
  f('FE', '+ Variation du passif circulant', []),
  tf('ZB', 'Flux de trésorerie provenant des activités opérationnelles', [...somme('FA'), ...moins('FB', 'FC', 'FD'), ...somme('FE')]),
  f('FF', '− Décaissements liés aux acquisitions d’immobilisations incorporelles', []),
  f('FG', '− Décaissements liés aux acquisitions d’immobilisations corporelles', []),
  f('FH', '− Décaissements liés aux acquisitions d’immobilisations financières', []),
  f('FI', '+ Encaissements liés aux cessions d’immobilisations incorporelles et corporelles', []),
  f('FJ', '+ Encaissements liés aux cessions d’immobilisations financières', []),
  tf('ZC', 'Flux de trésorerie provenant des activités d’investissement', [...moins('FF', 'FG', 'FH'), ...somme('FI', 'FJ')]),
  f('FK', '+ Augmentations de capital par apports nouveaux', []),
  f('FL', '+ Subventions d’investissement reçues', []),
  f('FM', '− Prélèvements sur le capital', []),
  f('FN', '− Dividendes versés', []),
  tf('ZD', 'Flux de trésorerie provenant des capitaux propres', [...somme('FK', 'FL'), ...moins('FM', 'FN')]),
  f('FO', '+ Emprunts', []),
  f('FP', '+ Autres dettes financières', []),
  f('FQ', '− Remboursements des emprunts et autres dettes financières', []),
  tf('ZE', 'Flux de trésorerie provenant des capitaux étrangers', [...somme('FO', 'FP'), ...moins('FQ')]),
  tf('ZF', 'Flux de trésorerie provenant des activités de financement', somme('ZD', 'ZE')),
  tf('ZG', 'VARIATION DE LA TRÉSORERIE NETTE DE LA PÉRIODE', somme('ZB', 'ZC', 'ZF')),
  tf('ZH', 'Trésorerie nette au 31 décembre', somme('ZG', 'ZA')),
];
