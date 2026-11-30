import { useEffect, useMemo, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { balance, grandLivre, journal } from '../domain/balance';
import { formaterDate, formaterMontant } from '../domain/montant';
import { exporterComptabilite } from '../export/excel';
import { telecharger } from './telecharger';
import type { Compte, Ecriture } from '../domain/types';
import { EcritureManuelle } from './EcritureManuelle';
import { useSync } from './SyncContext';

type Onglet = 'journal' | 'grand_livre' | 'balance' | 'manuelle';
const ONGLETS: { id: Onglet; libelle: string }[] = [
  { id: 'journal', libelle: 'Journal' },
  { id: 'grand_livre', libelle: 'Grand livre' },
  { id: 'balance', libelle: 'Balance' },
  { id: 'manuelle', libelle: 'Écriture manuelle' },
];
const CODES_JOURNAL: Ecriture['journal'][] = ['AC', 'VT', 'CA', 'BQ', 'OD', 'AN'];

export function Comptabilite() {
  const depot = useDepot();
  const { version } = useVersion();
  const { role } = useSync();
  const [donnees, setDonnees] = useState<{ ecritures: Ecriture[]; comptes: Compte[] } | null>(null);
  const [onglet, setOnglet] = useState<Onglet>('journal');
  const [du, setDu] = useState('');
  const [au, setAu] = useState('');
  const [codeJournal, setCodeJournal] = useState('');
  const [compte, setCompte] = useState('');

  useEffect(() => {
    let actif = true;
    Promise.all([depot.ecritures(), depot.comptes()]).then(([ecritures, comptes]) => {
      if (actif) setDonnees({ ecritures, comptes });
    });
    return () => { actif = false; };
  }, [depot, version]);

  const ecritures = donnees?.ecritures ?? [];
  const comptes = donnees?.comptes ?? [];
  const periode = useMemo(
    () => (du || au ? { du: du || '0000-01-01', au: au || '9999-12-31' } : undefined),
    [du, au],
  );

  const numeros = useMemo(
    () => [...new Set(ecritures.flatMap((e) => e.lignes.map((l) => l.compte)))].sort(),
    [ecritures],
  );
  const compteChoisi = compte || numeros[0] || '';
  const libelleCompte = (n: string) => comptes.find((c) => c.numero === n)?.libelle ?? 'Compte non répertorié';

  const bal = useMemo(() => balance(ecritures, comptes, periode), [ecritures, comptes, periode]);
  const equilibree = bal.totaux.debit === bal.totaux.credit;

  function exporter() {
    telecharger('comptabilite-officine.xlsx', exporterComptabilite(ecritures, comptes, periode));
  }

  if (!donnees) return <p className="chargement">Chargement…</p>;

  return (
    <div className="comptabilite">
      {!equilibree && (
        <p role="alert" className="bandeau-erreur">
          La balance n'est pas équilibrée : débit {formaterMontant(bal.totaux.debit)}, crédit {formaterMontant(bal.totaux.credit)}.
        </p>
      )}

      <div className="filtres">
        <label className="champ"><span>Du</span><input type="date" value={du} onChange={(e) => setDu(e.target.value)} /></label>
        <label className="champ"><span>Au</span><input type="date" value={au} onChange={(e) => setAu(e.target.value)} /></label>
        <button type="button" className="bouton" onClick={exporter}>Exporter en Excel</button>
      </div>

      <div role="tablist" className="onglets" aria-label="États comptables">
        {ONGLETS.filter((o) => o.id !== 'manuelle' || role !== 'saisie').map((o) => (
          <button
            key={o.id} type="button" role="tab" id={`onglet-${o.id}`}
            aria-selected={onglet === o.id} aria-controls="panneau-compta"
            className={onglet === o.id ? 'actif' : undefined}
            onClick={() => setOnglet(o.id)}
          >
            {o.libelle}
          </button>
        ))}
      </div>

      <section id="panneau-compta" role="tabpanel" aria-labelledby={`onglet-${onglet}`} className="carte">
        {onglet === 'journal' && (
          <>
            <label className="champ">
              <span>Journal</span>
              <select value={codeJournal} onChange={(e) => setCodeJournal(e.target.value)}>
                <option value="">Tous les journaux</option>
                {CODES_JOURNAL.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <div className="tableau-defilant">
              <table>
                <thead><tr><th>Date</th><th>Journal</th><th>Compte</th><th>Débit</th><th>Crédit</th></tr></thead>
                <tbody>
                  {journal(ecritures, (codeJournal || undefined) as Ecriture['journal'] | undefined, periode).map((e) => (
                    <JournalEcriture key={e.id} ecriture={e} />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {onglet === 'grand_livre' && (
          <>
            <label className="champ">
              <span>Compte</span>
              <select value={compteChoisi} onChange={(e) => setCompte(e.target.value)}>
                {numeros.map((n) => <option key={n} value={n}>{n} - {libelleCompte(n)}</option>)}
              </select>
            </label>
            <div className="tableau-defilant">
              <table>
                <thead><tr><th>Date</th><th>Journal</th><th>Libellé</th><th>Débit</th><th>Crédit</th><th>Solde</th></tr></thead>
                <tbody>
                  {grandLivre(ecritures, compteChoisi, periode).map((l, i) => (
                    <tr key={i}>
                      <td>{formaterDate(l.date)}</td><td>{l.journal}</td><td>{l.libelle}</td>
                      <td className="num">{formaterMontant(l.debit)}</td>
                      <td className="num">{formaterMontant(l.credit)}</td>
                      <td className="num">{formaterMontant(l.solde)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {onglet === 'manuelle' && role !== 'saisie' && <EcritureManuelle comptes={comptes} ecritures={ecritures} />}

        {onglet === 'balance' && (
          <div className="tableau-defilant">
            <table>
              <thead>
                <tr><th>Compte</th><th>Libellé</th><th>Débit</th><th>Crédit</th><th>Solde débiteur</th><th>Solde créditeur</th></tr>
              </thead>
              <tbody>
                {bal.lignes.map((l) => (
                  <tr key={l.compte}>
                    <td>{l.compte}</td><td>{l.libelle}</td>
                    <td className="num">{formaterMontant(l.debit)}</td>
                    <td className="num">{formaterMontant(l.credit)}</td>
                    <td className="num">{formaterMontant(l.soldeDebiteur)}</td>
                    <td className="num">{formaterMontant(l.soldeCrediteur)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td><td />
                  <td className="num">{formaterMontant(bal.totaux.debit)}</td>
                  <td className="num">{formaterMontant(bal.totaux.credit)}</td>
                  <td className="num">{formaterMontant(bal.totaux.soldeDebiteur)}</td>
                  <td className="num">{formaterMontant(bal.totaux.soldeCrediteur)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function JournalEcriture({ ecriture: e }: { ecriture: Ecriture }) {
  return (
    <>
      <tr className="entete-ecriture">
        <td>{formaterDate(e.date)}</td><td>{e.journal}</td><td colSpan={3}>{e.libelle}</td>
      </tr>
      {e.lignes.map((l, i) => (
        <tr key={i}>
          <td /><td /><td>{l.compte}</td>
          <td className="num">{l.debit ? formaterMontant(l.debit) : ''}</td>
          <td className="num">{l.credit ? formaterMontant(l.credit) : ''}</td>
        </tr>
      ))}
    </>
  );
}
