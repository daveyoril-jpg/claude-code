import { useEffect, useState, type FormEvent } from 'react';
import { useDepot, useVersion } from '../DepotContext';
import { formaterDate, lireDate } from '../../domain/montant';
import { messageErreur } from './outils';

export function Cloture() {
  const depot = useDepot();
  const { version, rafraichir } = useVersion();
  const [actuelle, setActuelle] = useState<string | null>(null);
  const [date, setDate] = useState('');
  const [erreur, setErreur] = useState('');

  useEffect(() => {
    let actif = true;
    depot.dateCloture().then((d) => { if (actif) setActuelle(d); });
    return () => { actif = false; };
  }, [depot, version]);

  async function cloturer(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    const iso = lireDate(date);
    if (!iso) return setErreur('Indiquez une date valide.');
    try {
      await depot.cloturerPeriode(iso);
      setDate('');
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err, 'Clôture impossible. Réessayez.'));
    }
  }

  return (
    <form className="carte formulaire" onSubmit={cloturer} noValidate>
      <h2>Clôture de période</h2>
      <p>{actuelle ? `Période clôturée jusqu'au ${formaterDate(actuelle)}` : 'Aucune période clôturée'}</p>
      <p className="aide">Une période clôturée est en lecture seule et ne peut pas être rouverte.</p>
      <label className="champ">
        <span>Clôturer jusqu'au</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      <div className="actions"><button type="submit" className="bouton">Clôturer la période</button></div>
    </form>
  );
}
