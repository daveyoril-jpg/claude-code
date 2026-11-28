import { useState, type FormEvent } from 'react';
import { useDepot, useVersion } from '../DepotContext';
import type { Compte, ModePaiement, Parametres } from '../../domain/types';
import { identifiant, messageErreur } from './outils';

interface Props { parametres: Parametres; comptes: Compte[] }

export function ModesPaiement({ parametres, comptes }: Props) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [libelle, setLibelle] = useState('');
  const [compte, setCompte] = useState('');
  const [edition, setEdition] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');

  function reinitialiser() { setLibelle(''); setCompte(''); setEdition(null); }

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    setMessage('');
    const nom = libelle.trim();
    const numero = compte.trim();
    if (!nom) return setErreur('Indiquez le libellé du mode de paiement.');
    if (!/^\d{2,}$/.test(numero)) return setErreur('Indiquez un numéro de compte (chiffres uniquement).');
    const id = edition ?? identifiant(nom);
    if (!id) return setErreur('Le libellé doit contenir au moins une lettre ou un chiffre.');
    if (!edition && parametres.modesPaiement.some((m) => m.id === id)) {
      return setErreur('Un mode de paiement portant ce nom existe déjà.');
    }
    const mode: ModePaiement = { id, libelle: nom, compte: numero };
    try {
      if (!comptes.some((c) => c.numero === numero)) {
        await depot.enregistrerCompte({ numero, libelle: nom, classe: Number(numero[0]) });
      }
      const courants = await depot.parametres();
      if (!edition && courants.modesPaiement.some((m) => m.id === id)) {
        return setErreur('Un mode de paiement portant ce nom existe déjà.');
      }
      const modes = edition
        ? courants.modesPaiement.map((m) => (m.id === edition ? mode : m))
        : [...courants.modesPaiement, mode];
      await depot.enregistrerParametres({ ...courants, modesPaiement: modes });
      setMessage(edition ? 'Mode de paiement modifié' : 'Mode de paiement ajouté');
      reinitialiser();
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  }

  return (
    <form className="carte formulaire" onSubmit={enregistrer} noValidate>
      <h2>Modes de paiement</h2>
      <ul className="liste-simple">
        {parametres.modesPaiement.map((m) => (
          <li key={m.id}>
            <span>{m.libelle} (compte {m.compte})</span>
            <button type="button" className="bouton secondaire" aria-label={`Modifier le mode ${m.libelle}`}
              onClick={() => { setEdition(m.id); setLibelle(m.libelle); setCompte(m.compte); setMessage(''); setErreur(''); }}>
              Modifier
            </button>
          </li>
        ))}
      </ul>
      <label className="champ">
        <span>Libellé du mode de paiement</span>
        <input type="text" value={libelle} onChange={(e) => setLibelle(e.target.value)} />
      </label>
      <label className="champ">
        <span>Compte du mode de paiement</span>
        <input type="text" inputMode="numeric" value={compte} onChange={(e) => setCompte(e.target.value)} list="comptes-existants" />
      </label>
      <datalist id="comptes-existants">
          {comptes.map((c) => <option key={c.numero} value={c.numero}>{c.libelle}</option>)}
        </datalist>
      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {message && <p role="status" className="succes">{message}</p>}
      <div className="actions">
        <button type="submit" className="bouton">{edition ? 'Enregistrer le mode de paiement' : 'Ajouter le mode de paiement'}</button>
        {edition && <button type="button" className="bouton secondaire" onClick={reinitialiser}>Annuler</button>}
      </div>
    </form>
  );
}
