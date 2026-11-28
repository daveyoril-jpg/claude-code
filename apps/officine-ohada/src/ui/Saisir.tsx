import { useState } from 'react';
import { FormulaireOperation, LIBELLES_TYPES, TYPES_AUTRES, aujourdhui } from './FormulaireOperation';
import type { TypeOperation } from '../domain/types';

type Choix = 'achat' | 'vente_jour' | 'depense' | 'autre';

const BOUTONS: { choix: Choix; libelle: string }[] = [
  { choix: 'achat', libelle: LIBELLES_TYPES.achat },
  { choix: 'vente_jour', libelle: LIBELLES_TYPES.vente_jour },
  { choix: 'depense', libelle: LIBELLES_TYPES.depense },
  { choix: 'autre', libelle: 'Autre opération' },
];

export function Saisir() {
  const [choix, setChoix] = useState<Choix | null>(null);
  const [date, setDate] = useState(aujourdhui());
  const [cle, setCle] = useState(0);
  const [message, setMessage] = useState('');

  return (
    <>
      <div className="gros-boutons">
        {BOUTONS.map((b) => (
          <button
            key={b.choix} type="button"
            className={`bouton gros${choix === b.choix ? ' actif' : ''}`}
            aria-pressed={choix === b.choix}
            onClick={() => { setChoix(b.choix); setMessage(''); setCle((c) => c + 1); }}
          >
            {b.libelle}
          </button>
        ))}
      </div>
      {message && <p role="status" className="succes">{message}</p>}
      {choix && (
        <FormulaireOperation
          key={`${choix}-${cle}`}
          type={choix === 'autre' ? TYPES_AUTRES[0] : (choix as TypeOperation)}
          typesChoisissables={choix === 'autre' ? TYPES_AUTRES : undefined}
          dateInitiale={date}
          onEnregistre={(op) => { setDate(op.date); setMessage('Opération enregistrée'); setCle((c) => c + 1); }}
        />
      )}
    </>
  );
}
