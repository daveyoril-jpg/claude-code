import { useState } from 'react';
import { useDepot, useVersion } from '../DepotContext';
import { exporterSauvegarde, restaurerSauvegarde } from '../../export/sauvegarde';
import { aujourdhui } from '../FormulaireOperation';
import { telecharger } from '../telecharger';
import { messageErreur } from './outils';

export function Sauvegarde() {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');

  async function sauvegarder() {
    setErreur('');
    setMessage('');
    try {
      telecharger(`sauvegarde-officine-${aujourdhui()}.xlsx`, await exporterSauvegarde(depot));
    } catch (err) {
      setErreur(messageErreur(err, 'Sauvegarde impossible. Réessayez.'));
    }
  }

  async function restaurer(fichier: File | undefined) {
    if (!fichier) return;
    if (!window.confirm('La restauration remplace toutes les données de cet appareil. Continuer ?')) return;
    setErreur('');
    setMessage('');
    try {
      await restaurerSauvegarde(depot, await fichier.arrayBuffer());
      setMessage('Sauvegarde restaurée');
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err, 'Impossible de lire cette sauvegarde.'));
    }
  }

  return (
    <section className="carte formulaire">
      <h2>Sauvegarde et restauration</h2>
      <div className="actions">
        <button type="button" className="bouton" onClick={sauvegarder}>Télécharger la sauvegarde</button>
      </div>
      <p className="aide">La restauration remplace toutes les données actuelles.</p>
      <label className="champ">
        <span>Restaurer une sauvegarde</span>
        <input type="file" accept=".xlsx" onChange={(e) => { restaurer(e.target.files?.[0]); e.target.value = ''; }} />
      </label>
      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {message && <p role="status" className="succes">{message}</p>}
    </section>
  );
}
