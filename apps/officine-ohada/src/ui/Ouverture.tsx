import { useEffect, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { ErreurSaisie } from '../domain/ecritures';
import { formaterMontant, lireDate, lireMontant } from '../domain/montant';
import type { SoldeOuverture } from '../domain/ouverture';
import type { Compte } from '../domain/types';

interface Ligne { cle: number; compte: string; montant: string; sens: 'debit' | 'credit' }

let prochaineCle = 1;
const nouvelleLigne = (p: Partial<Ligne> = {}): Ligne => ({ cle: prochaineCle++, compte: '', montant: '', sens: 'debit', ...p });

export function Ouverture() {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [comptes, setComptes] = useState<Compte[]>([]);
  const [lignes, setLignes] = useState<Ligne[]>([nouvelleLigne()]);
  const [date, setDate] = useState('');
  const [pret, setPret] = useState(false);
  const [erreur, setErreur] = useState('');
  const [ecart, setEcart] = useState<number | null>(null);

  // Chargement initial : comptes, date d'exercice et écriture d'ouverture existante.
  useEffect(() => {
    let actif = true;
    Promise.all([depot.comptes(), depot.parametres(), depot.ecritures()]).then(([cs, p, ecritures]) => {
      if (!actif) return;
      setComptes([...cs].sort((a, b) => a.numero.localeCompare(b.numero)));
      const existante = ecritures.find((e) => e.journal === 'AN');
      setDate(existante?.date ?? p.exercice.debut);
      const pre = existante?.lignes
        .filter((l) => l.compte !== '104')
        .map((l) => nouvelleLigne(l.debit > 0
          ? { compte: l.compte, montant: String(l.debit), sens: 'debit' }
          : { compte: l.compte, montant: String(l.credit), sens: 'credit' }));
      if (pre && pre.length > 0) setLignes(pre);
      setPret(true);
    });
    return () => { actif = false; };
  }, [depot]);

  const maj = (cle: number, p: Partial<Ligne>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...p } : l)));

  async function enregistrer() {
    setErreur('');
    setEcart(null);
    const dateIso = lireDate(date);
    if (!dateIso) return setErreur('Indiquez une date valide.');
    const soldes: SoldeOuverture[] = [];
    for (const [i, l] of lignes.entries()) {
      if (!l.compte && l.montant.trim() === '') continue;
      if (!l.compte) return setErreur(`Ligne ${i + 1} : choisissez un compte.`);
      const montant = lireMontant(l.montant);
      if (montant === null) return setErreur(`Ligne ${i + 1} : indiquez un montant entier.`);
      soldes.push({ compte: l.compte, montant, sens: l.sens });
    }
    try {
      const r = await depot.enregistrerOuverture(soldes, dateIso);
      setEcart(r.ecart);
      rafraichir();
    } catch (e) {
      setErreur(e instanceof ErreurSaisie ? e.message : 'Enregistrement impossible. Réessayez.');
    }
  }

  if (!pret) return <p className="chargement">Chargement…</p>;

  return (
    <div className="formulaire carte">
      <label className="champ">
        <span>Date du bilan d'ouverture</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>

      {lignes.map((l, i) => (
        <div key={l.cle} className="ligne-ouverture">
          <label className="champ">
            <span>Compte {i + 1}</span>
            <select value={l.compte} onChange={(e) => maj(l.cle, { compte: e.target.value })}>
              <option value="">(choisir)</option>
              {comptes.map((c) => <option key={c.numero} value={c.numero}>{c.numero} - {c.libelle}</option>)}
            </select>
          </label>
          <label className="champ">
            <span>Montant {i + 1}</span>
            <input type="text" inputMode="numeric" value={l.montant} onChange={(e) => maj(l.cle, { montant: e.target.value })} />
          </label>
          <label className="champ">
            <span>Sens {i + 1}</span>
            <select value={l.sens} onChange={(e) => maj(l.cle, { sens: e.target.value as Ligne['sens'] })}>
              <option value="debit">Débit</option>
              <option value="credit">Crédit</option>
            </select>
          </label>
          {lignes.length > 1 && (
            <button type="button" className="bouton secondaire" aria-label={`Supprimer la ligne ${i + 1}`}
              onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))}>×</button>
          )}
        </div>
      ))}

      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {ecart !== null && (
        <p role="status" className="succes">Écart porté au compte de l'exploitant : {formaterMontant(ecart)}</p>
      )}
      <div className="actions">
        <button type="button" className="bouton secondaire" onClick={() => setLignes((ls) => [...ls, nouvelleLigne()])}>Ajouter une ligne</button>
        <button type="button" className="bouton" onClick={enregistrer}>Enregistrer le bilan d'ouverture</button>
      </div>
    </div>
  );
}
