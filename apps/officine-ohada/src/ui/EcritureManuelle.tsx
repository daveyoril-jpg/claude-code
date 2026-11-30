import { useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { ErreurSaisie } from '../domain/ecritures';
import { formaterDate, formaterMontant } from '../domain/montant';
import type { Compte, Ecriture } from '../domain/types';

interface LigneSaisie { compte: string; debit: string; credit: string }
const LIGNE_VIDE: LigneSaisie = { compte: '', debit: '', credit: '' };

/** Montant saisi : entier ≥ 0 ; vide = 0 ; tout autre texte = NaN (donc refusé). */
function lireMontant(s: string): number {
  const t = s.replace(/\s/g, '');
  return t === '' ? 0 : /^\d+$/.test(t) ? Number(t) : NaN;
}

export function EcritureManuelle({ comptes, ecritures }: { comptes: Compte[]; ecritures: Ecriture[] }) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [date, setDate] = useState('');
  const [libelle, setLibelle] = useState('');
  const [lignes, setLignes] = useState<LigneSaisie[]>([{ ...LIGNE_VIDE }, { ...LIGNE_VIDE }]);
  const [erreur, setErreur] = useState<string | null>(null);

  const montants = lignes.map((l) => ({ debit: lireMontant(l.debit), credit: lireMontant(l.credit) }));
  const totalDebit = montants.reduce((s, m) => s + (m.debit || 0), 0);
  const totalCredit = montants.reduce((s, m) => s + (m.credit || 0), 0);
  const equilibree = totalDebit === totalCredit && totalDebit > 0
    && montants.every((m) => !Number.isNaN(m.debit) && !Number.isNaN(m.credit))
    && lignes.every((l, i) => (montants[i].debit > 0 || montants[i].credit > 0) && !!l.compte);
  const pret = equilibree && !!date && libelle.trim() !== '';

  const modifier = (i: number, champ: keyof LigneSaisie, valeur: string) =>
    setLignes((ls) => ls.map((l, j) => (j === i ? { ...l, [champ]: valeur } : l)));

  async function enregistrer(ev: React.FormEvent) {
    ev.preventDefault();
    setErreur(null);
    try {
      await depot.ajouterEcritureManuelle({
        date, libelle,
        lignes: lignes.map((l, i) => ({ compte: l.compte, debit: montants[i].debit, credit: montants[i].credit })),
      });
      setDate(''); setLibelle(''); setLignes([{ ...LIGNE_VIDE }, { ...LIGNE_VIDE }]);
      rafraichir();
    } catch (e) {
      if (e instanceof ErreurSaisie) setErreur(e.message); else throw e;
    }
  }

  async function supprimer(e: Ecriture) {
    if (!window.confirm(`Supprimer l'écriture « ${e.libelle} » du ${formaterDate(e.date)} ?`)) return;
    setErreur(null);
    try {
      await depot.supprimerEcritureManuelle(e.id);
      rafraichir();
    } catch (err) {
      if (err instanceof ErreurSaisie) setErreur(err.message); else throw err;
    }
  }

  const manuelles = ecritures
    .filter((e) => e.journal === 'OD' && e.operationId === null && !e.id.startsWith('acq-'))
    .sort((a, b) => a.date.localeCompare(b.date));

  return (
    <div className="ecriture-manuelle">
      <form onSubmit={enregistrer}>
        <div className="filtres">
          <label className="champ"><span>Date de l'écriture</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="champ"><span>Libellé</span>
            <input type="text" value={libelle} onChange={(e) => setLibelle(e.target.value)} />
          </label>
        </div>
        <div className="tableau-defilant">
          <table>
            <thead><tr><th>Compte</th><th>Débit</th><th>Crédit</th><th /></tr></thead>
            <tbody>
              {lignes.map((l, i) => (
                <tr key={i}>
                  <td>
                    <select aria-label={`Compte ligne ${i + 1}`} value={l.compte} onChange={(e) => modifier(i, 'compte', e.target.value)}>
                      <option value="">Choisir un compte</option>
                      {comptes.map((c) => <option key={c.numero} value={c.numero}>{c.numero} - {c.libelle}</option>)}
                    </select>
                  </td>
                  <td><input inputMode="numeric" aria-label={`Débit ligne ${i + 1}`} value={l.debit} onChange={(e) => modifier(i, 'debit', e.target.value)} /></td>
                  <td><input inputMode="numeric" aria-label={`Crédit ligne ${i + 1}`} value={l.credit} onChange={(e) => modifier(i, 'credit', e.target.value)} /></td>
                  <td>
                    {lignes.length > 2 && (
                      <button type="button" className="bouton" onClick={() => setLignes((ls) => ls.filter((_, j) => j !== i))}>
                        Retirer la ligne {i + 1}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Totaux</td>
                <td className="num" data-testid="total-debit">{formaterMontant(totalDebit)}</td>
                <td className="num" data-testid="total-credit">{formaterMontant(totalCredit)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        {totalDebit !== totalCredit && (
          <p role="status">Écart : {formaterMontant(Math.abs(totalDebit - totalCredit))} (débit et crédit doivent être égaux).</p>
        )}
        {erreur && <p role="alert" className="bandeau-erreur">{erreur}</p>}
        <button type="button" className="bouton" onClick={() => setLignes((ls) => [...ls, { ...LIGNE_VIDE }])}>Ajouter une ligne</button>
        {' '}
        <button type="submit" className="bouton principal" disabled={!pret}>Enregistrer l'écriture</button>
      </form>

      <h3>Écritures manuelles enregistrées</h3>
      {manuelles.length === 0 ? <p>Aucune écriture manuelle.</p> : (
        <ul className="liste-ecritures">
          {manuelles.map((e) => (
            <li key={e.id}>
              {formaterDate(e.date)} - {e.libelle} ({e.lignes.map((l) => `${l.compte} ${l.debit ? 'D ' + formaterMontant(l.debit) : 'C ' + formaterMontant(l.credit)}`).join(' / ')}){' '}
              <button type="button" className="bouton" onClick={() => supprimer(e)}>Supprimer</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
