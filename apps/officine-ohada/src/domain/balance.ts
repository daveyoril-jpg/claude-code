import type { Montant } from './montant';
import type { Compte, Ecriture } from './types';

type Periode = { du: string; au: string };

export interface LigneGrandLivre { date: string; journal: string; libelle: string; debit: Montant; credit: Montant; solde: Montant }
export interface LigneBalance { compte: string; libelle: string; debit: Montant; credit: Montant; soldeDebiteur: Montant; soldeCrediteur: Montant }

const dansPeriode = (e: Ecriture, p?: Periode) => !p || (e.date >= p.du && e.date <= p.au);

const parDateId = (a: Ecriture, b: Ecriture) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Écritures filtrées (journal, période incluse) et triées par date puis id. */
export function journal(ecritures: Ecriture[], code?: Ecriture['journal'], periode?: Periode): Ecriture[] {
  return ecritures
    .filter((e) => (!code || e.journal === code) && dansPeriode(e, periode))
    .sort(parDateId);
}

/**
 * Mouvements d'un compte avec solde cumulé (débiteur positif). Sur une période, une première ligne
 * « Report à nouveau » reprend le solde des écritures antérieures au début de la période.
 */
export function grandLivre(ecritures: Ecriture[], compte: string, periode?: Periode): LigneGrandLivre[] {
  let solde = 0;
  const lignes: LigneGrandLivre[] = [];
  if (periode) {
    let anterieures = false;
    for (const e of ecritures) {
      if (e.date >= periode.du) continue;
      for (const l of e.lignes) {
        if (l.compte !== compte) continue;
        anterieures = true;
        solde += l.debit - l.credit;
      }
    }
    if (anterieures) lignes.push({ date: periode.du, journal: '', libelle: 'Report à nouveau', debit: 0, credit: 0, solde });
  }
  for (const e of journal(ecritures, undefined, periode)) {
    for (const l of e.lignes) {
      if (l.compte !== compte) continue;
      solde += l.debit - l.credit;
      lignes.push({ date: e.date, journal: e.journal, libelle: e.libelle, debit: l.debit, credit: l.credit, solde });
    }
  }
  return lignes;
}

export function balance(
  ecritures: Ecriture[],
  comptes: Compte[],
  periode?: Periode,
): { lignes: LigneBalance[]; totaux: { debit: Montant; credit: Montant; soldeDebiteur: Montant; soldeCrediteur: Montant } } {
  const cumuls = new Map<string, { debit: Montant; credit: Montant }>();
  for (const e of ecritures) {
    if (!dansPeriode(e, periode)) continue;
    for (const l of e.lignes) {
      const c = cumuls.get(l.compte) ?? { debit: 0, credit: 0 };
      c.debit += l.debit;
      c.credit += l.credit;
      cumuls.set(l.compte, c);
    }
  }
  const lignes: LigneBalance[] = [...cumuls.entries()]
    .filter(([, c]) => c.debit !== 0 || c.credit !== 0)
    .map(([compte, c]) => ({
      compte,
      libelle: comptes.find((p) => p.numero === compte)?.libelle ?? 'Compte non répertorié',
      debit: c.debit,
      credit: c.credit,
      soldeDebiteur: Math.max(c.debit - c.credit, 0),
      soldeCrediteur: Math.max(c.credit - c.debit, 0),
    }))
    .sort((a, b) => (a.compte < b.compte ? -1 : a.compte > b.compte ? 1 : 0));
  const totaux = lignes.reduce(
    (t, l) => ({
      debit: t.debit + l.debit,
      credit: t.credit + l.credit,
      soldeDebiteur: t.soldeDebiteur + l.soldeDebiteur,
      soldeCrediteur: t.soldeCrediteur + l.soldeCrediteur,
    }),
    { debit: 0, credit: 0, soldeDebiteur: 0, soldeCrediteur: 0 },
  );
  return { lignes, totaux };
}
