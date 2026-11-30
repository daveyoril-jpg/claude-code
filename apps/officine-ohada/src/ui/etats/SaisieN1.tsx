import { useRef, useState, type FormEvent } from 'react';
import { useDepot, useVersion } from '../DepotContext';
import { lireMontant } from '../../domain/montant';
import type { ChiffresN1 } from '../../domain/n1-validation';
import { RUBRIQUES, RUBRIQUES_TFT, type Rubrique } from '../../etats/referentiel';
import { messageErreur } from '../parametres/outils';

const GROUPES: { titre: string; rubriques: Rubrique[] }[] = [
  { titre: 'Compte de résultat', rubriques: RUBRIQUES.filter((r) => r.etat === 'resultat') },
  { titre: 'Tableau des flux de trésorerie', rubriques: RUBRIQUES_TFT },
];

const memesChiffres = (a: ChiffresN1, b: ChiffresN1) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([code, m]) => b[code] === m);

/**
 * Chiffres N-1 du premier exercice (écritures de l'exercice précédent absentes) : montants entiers par rubrique
 * du compte de résultat (TA…XI) et du TFT ; un total laissé vide est recalculé à partir de ses composantes.
 */
export function SaisieN1({ annee, valeurs }: { annee: string; valeurs: ChiffresN1 | null }) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [saisie, setSaisie] = useState<Record<string, string>>(
    () => Object.fromEntries(Object.entries(valeurs ?? {}).map(([code, m]) => [code, String(m)])),
  );
  const [erreur, setErreur] = useState('');
  const [succes, setSucces] = useState('');
  const [enCours, setEnCours] = useState(false);
  const enCoursRef = useRef(false);
  /** Derniers chiffres enregistrés : un second appui, même après la fin du premier envoi, ne réécrit rien. */
  const enregistres = useRef<ChiffresN1>(valeurs ?? {});

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    if (enCoursRef.current) return;
    setErreur(''); setSucces('');
    const chiffres: ChiffresN1 = {};
    for (const [code, texte] of Object.entries(saisie)) {
      if (texte.trim() === '') continue;
      const m = lireMontant(texte);
      if (m === null) return setErreur(`Montant invalide pour la rubrique ${code} : entrez un nombre entier.`);
      chiffres[code] = m;
    }
    if (memesChiffres(chiffres, enregistres.current)) return setSucces('Chiffres N-1 enregistrés.');
    enCoursRef.current = true;
    setEnCours(true);
    try {
      await depot.ecrireN1(annee, chiffres);
      enregistres.current = chiffres;
      setSucces('Chiffres N-1 enregistrés.');
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      enCoursRef.current = false;
      setEnCours(false);
    }
  }

  return (
    <details className="carte saisie-n1" open={!valeurs || Object.keys(valeurs).length === 0}>
      <summary>Chiffres N-1 (premier exercice)</summary>
      <form className="formulaire" onSubmit={enregistrer} noValidate>
        <p className="aide">
          Les écritures de l'exercice précédent ne sont pas dans l'application : reportez les montants N-1 de vos
          derniers états (en FCFA). Un total laissé vide est recalculé.
        </p>
        {GROUPES.map((g) => (
          <fieldset key={g.titre} className="champ grille-n1">
            <legend>{g.titre}</legend>
            {g.rubriques.map((r) => (
              <label key={r.code} className="ligne-n1">
                <span>{r.code} — {r.libelle}</span>
                <input
                  inputMode="numeric" aria-label={`N-1 ${r.code} — ${r.libelle}`} value={saisie[r.code] ?? ''}
                  onChange={(e) => setSaisie({ ...saisie, [r.code]: e.target.value })}
                />
              </label>
            ))}
          </fieldset>
        ))}
        {erreur && <p role="alert" className="erreur">{erreur}</p>}
        {succes && <p role="status" className="succes">{succes}</p>}
        <div className="actions"><button type="submit" className="bouton" disabled={enCours}>Enregistrer les chiffres N-1</button></div>
      </form>
    </details>
  );
}
