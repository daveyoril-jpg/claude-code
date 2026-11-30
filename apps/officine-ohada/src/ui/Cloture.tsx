import { useEffect, useRef, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { useSync } from './SyncContext';
import { balance } from '../domain/balance';
import { anneeExercice, ecrituresDeLExercice, type PropositionCloture } from '../domain/cloture';
import { formaterDate, formaterMontant, lireMontant } from '../domain/montant';
import type { Compte, Ecriture, Parametres } from '../domain/types';
import { messageErreur } from './parametres/outils';

interface Donnees { parametres: Parametres; ecritures: Ecriture[]; comptes: Compte[]; enFile: number; refus: number }
interface Verification { libelle: string; ok: boolean; detail?: string }

const TITRES = ['Vérifications', 'Stock final', 'Aperçu des écritures', 'Affectation du résultat'];

function verifications(d: Donnees, enLigne: boolean): Verification[] {
  const { totaux } = balance(ecrituresDeLExercice(d.ecritures, d.parametres.exercice), d.comptes);
  const liste: Verification[] = [{
    libelle: 'Balance équilibrée',
    ok: totaux.debit === totaux.credit,
    detail: totaux.debit === totaux.credit ? undefined
      : `débit ${formaterMontant(totaux.debit)}, crédit ${formaterMontant(totaux.credit)}`,
  }];
  if (enLigne) {
    liste.push({ libelle: 'Aucune modification refusée en attente', ok: d.refus === 0, detail: d.refus ? `${d.refus} refus à voir dans Compte` : undefined });
    liste.push({ libelle: 'Synchronisation à jour', ok: d.enFile === 0, detail: d.enFile ? `${d.enFile} modification(s) à envoyer` : undefined });
  }
  return liste;
}

/** Assistant de clôture de l'exercice ouvert, en quatre étapes. */
export function Cloture() {
  const depot = useDepot();
  const { version, rafraichir } = useVersion();
  const { officineId, enAttente, refus } = useSync();
  const nbRefus = refus?.length ?? 0;
  const [donnees, setDonnees] = useState<Donnees | null>(null);
  const [etape, setEtape] = useState(1);
  const [stock, setStock] = useState('');
  const [proposition, setProposition] = useState<PropositionCloture | null>(null);
  const [compte, setCompte] = useState('');
  /** Compte d'affectation modifié à la main : gardé quand on revient en arrière dans l'assistant. */
  const [compteModifie, setCompteModifie] = useState(false);
  const [erreurChargement, setErreurChargement] = useState('');
  const enCoursRef = useRef(false);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    let actif = true;
    Promise.all([depot.parametres(), depot.ecritures(), depot.comptes(), depot.fileSync(), depot.refusSync()])
      .then(([parametres, ecritures, comptes, file, refusDepot]) => {
        if (actif) setDonnees({ parametres, ecritures, comptes, enFile: file.length, refus: refusDepot.length });
      })
      .catch(() => { if (actif) setErreurChargement('Impossible de lire les données. Rechargez la page.'); });
    return () => { actif = false; };
  }, [depot, version, enAttente, nbRefus]);

  if (erreurChargement) return <p role="alert" className="carte erreur">{erreurChargement}</p>;
  if (!donnees) return <p className="chargement">Chargement…</p>;
  const { exercice, forme } = donnees.parametres;
  const annee = anneeExercice(exercice);
  const controles = verifications(donnees, !!officineId);
  const stockLu = lireMontant(stock);
  const stockValide = stock.trim() !== '' && stockLu !== null && stockLu >= 0;

  const allerA = (n: number) => { setErreur(''); setMessage(''); setEtape(n); };

  async function preparerApercu() {
    setErreur(''); setMessage('');
    try {
      const p = await depot.proposition(stockLu!);
      setProposition(p);
      if (!compteModifie) setCompte(forme === 'entreprise_individuelle' ? '104' : p.resultatApres >= 0 ? '131' : '139');
      setEtape(3);
    } catch (err) {
      setErreur(messageErreur(err, 'Aperçu impossible. Réessayez.'));
    }
  }

  async function cloturer() {
    setErreur('');
    if (enCoursRef.current) return;
    if (!window.confirm(`La clôture est définitive pour l'exercice ${annee}. Continuer ?`)) return;
    enCoursRef.current = true;
    setEnCours(true);
    try {
      await depot.cloturerExercice(stockLu, { compteResultat: compte.trim() });
      setMessage(`Exercice ${annee} clôturé`);
      setEtape(1); setStock(''); setProposition(null); setCompte(''); setCompteModifie(false);
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err, 'Clôture impossible. Réessayez.'));
    } finally {
      enCoursRef.current = false;
      setEnCours(false);
    }
  }

  const suivantPossible = etape === 1 ? controles.every((c) => c.ok) : etape === 2 ? stockValide : true;
  const suivant = etape === 2 ? preparerApercu : () => allerA(etape + 1);

  return (
    <div className="cloture-exercice">
      {message && <p role="status" className="succes">{message}</p>}
      <section className="carte formulaire">
        <h2>Exercice {annee} — du {formaterDate(exercice.debut)} au {formaterDate(exercice.fin)}</h2>
        <p className="aide">Étape {etape} sur 4 : {TITRES[etape - 1]}</p>

        {etape === 1 && (
          <ul className="liste-simple verifications">
            {controles.map((c) => (
              <li key={c.libelle} className={c.ok ? 'ok' : 'echec'}>
                <span>{c.ok ? '✓' : '✗'} {c.libelle}{c.detail ? ` : ${c.detail}` : ''}</span>
              </li>
            ))}
          </ul>
        )}

        {etape === 2 && (
          <label className="champ">
            <span>Stock au {formaterDate(exercice.fin)} (FCFA)</span>
            <input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} />
          </label>
        )}
        {etape === 2 && <p className="aide">Valeur du stock compté en fin d'exercice ; 0 si aucun stock.</p>}

        {etape === 3 && proposition && <Apercu proposition={proposition} />}

        {etape === 4 && proposition && (
          <>
            <label className="champ">
              <span>Compte d'affectation du résultat</span>
              <input inputMode="numeric" value={compte} onChange={(e) => { setCompte(e.target.value); setCompteModifie(true); }} />
            </label>
            <p className="aide">
              {forme === 'entreprise_individuelle'
                ? "104 Compte de l'exploitant pour une entreprise individuelle."
                : '131 Résultat net : bénéfice, ou 139 Résultat net : perte.'}
            </p>
            <p>Résultat de l'exercice : {formaterMontant(proposition.resultatApres)}</p>
          </>
        )}

        {erreur && <p role="alert" className="erreur">{erreur}</p>}
        <div className="actions">
          {etape > 1 && <button type="button" className="bouton secondaire" onClick={() => allerA(etape - 1)}>Précédent</button>}
          {etape < 4 && <button type="button" className="bouton" disabled={!suivantPossible} onClick={suivant}>Suivant</button>}
          {etape === 4 && (
            <button type="button" className="bouton danger" disabled={enCours || compte.trim() === ''} onClick={cloturer}>
              Clôturer l'exercice
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function Apercu({ proposition: p }: { proposition: PropositionCloture }) {
  return (
    <>
      <p>
        Stock initial : {formaterMontant(p.stockInitial)} — stock final : {formaterMontant(p.stockFinal)}
      </p>
      {p.ecritures.length === 0 ? <p>Aucune écriture d'inventaire à passer.</p> : (
        <div className="tableau-defilant">
          <table>
            <thead><tr><th>Date</th><th>Libellé</th><th>Compte</th><th>Débit</th><th>Crédit</th></tr></thead>
            <tbody>
              {p.ecritures.map((e) => [
                <tr key={e.id} className="entete-ecriture"><td>{formaterDate(e.date)}</td><td colSpan={4}>{e.libelle}</td></tr>,
                ...e.lignes.map((l, i) => (
                  <tr key={`${e.id}-${i}`}>
                    <td /><td /><td>{l.compte}</td>
                    <td className="num">{l.debit ? formaterMontant(l.debit) : ''}</td>
                    <td className="num">{l.credit ? formaterMontant(l.credit) : ''}</td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      )}
      {p.comptesACreer.length > 0 && (
        <p className="aide">Comptes créés : {p.comptesACreer.map((c) => `${c.numero} ${c.libelle}`).join(', ')}.</p>
      )}
      <p>Résultat avant inventaire : <strong data-testid="resultat-avant">{formaterMontant(p.resultatAvant)}</strong></p>
      <p>Résultat après inventaire : <strong data-testid="resultat-apres">{formaterMontant(p.resultatApres)}</strong></p>
    </>
  );
}
