import { useEffect, useMemo, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { anneeExercice, type Exercice } from '../domain/cloture';
import { formaterDate, formaterMontant } from '../domain/montant';
import type { ChiffresN1 } from '../domain/n1-validation';
import { proposerSysteme } from '../domain/parametres';
import type { Compte, Ecriture, Immobilisation, Parametres } from '../domain/types';
import { assemblerEtats, AVERTISSEMENT, verifierControles } from '../etats/assembler';
import { compteResultat, mouvements, n1Calculable } from '../etats/compte-resultat';
import { exercicePrecedent } from '../etats/n1';
import { exporterEtatsExcel } from '../export/etats-excel';
import { PROVISOIRE, sectionsEtats } from '../export/etats-tableaux';
import { telecharger } from './telecharger';
import { messageErreur } from './parametres/outils';
import { BlocControles, TableauxEtat } from './etats/TableauxEtat';
import { SaisieN1 } from './etats/SaisieN1';

type Systeme = Parametres['systeme'];
interface Donnees { ecritures: Ecriture[]; comptes: Compte[]; immobilisations: Immobilisation[]; parametres: Parametres }
interface Onglet { id: string; libelle: string; feuilles: string[] }

const ONGLETS: Record<Systeme, Onglet[]> = {
  normal: [
    { id: 'bilan', libelle: 'Bilan', feuilles: ['Bilan actif', 'Bilan passif'] },
    { id: 'cr', libelle: 'Compte de résultat', feuilles: ['Compte de résultat'] },
    { id: 'tft', libelle: 'TFT', feuilles: ['TFT'] },
    { id: 'notes', libelle: 'Notes', feuilles: ['Notes'] },
  ],
  SMT: [{ id: 'smt', libelle: 'Recettes et dépenses', feuilles: ['Recettes et dépenses'] }],
};

const LIBELLE_SYSTEME: Record<Systeme, string> = { normal: 'système normal', SMT: 'SMT' };

/**
 * Exercice en cours puis exercices clôturés (du plus récent au plus ancien) : dates enregistrées à la clôture,
 * sinon (clôture antérieure à leur enregistrement) chacun d'un an avant le suivant.
 */
function exercicesProposes(p: Parametres): { annee: string; exercice: Exercice }[] {
  const courante = anneeExercice(p.exercice);
  const annees = [courante, ...p.exercicesClotures.filter((a) => a !== courante).sort().reverse()];
  return annees.map((annee) => {
    const enregistre = p.exercicesDates[annee];
    if (enregistre) return { annee, exercice: enregistre };
    let exercice: Exercice = p.exercice;
    for (let k = Number(courante) - Number(annee); k > 0; k -= 1) exercice = exercicePrecedent(exercice, p.exercicesDates);
    return { annee, exercice };
  });
}

export function Etats() {
  const depot = useDepot();
  const { version } = useVersion();
  const [donnees, setDonnees] = useState<Donnees | null>(null);
  const [annee, setAnnee] = useState<string | null>(null);
  const [systeme, setSysteme] = useState<Systeme | null>(null);
  const [n1, setN1] = useState<{ annee: string; valeurs: ChiffresN1 | null } | null>(null);
  const [onglet, setOnglet] = useState('');
  const [erreurExport, setErreurExport] = useState('');
  const [erreurChargement, setErreurChargement] = useState('');

  useEffect(() => {
    let actif = true;
    Promise.all([depot.ecritures(), depot.comptes(), depot.immobilisations(), depot.parametres()])
      .then(([ecritures, comptes, immobilisations, parametres]) => {
        if (actif) setDonnees({ ecritures, comptes, immobilisations, parametres });
      })
      .catch(() => { if (actif) setErreurChargement('Impossible de lire les données. Rechargez la page.'); });
    return () => { actif = false; };
  }, [depot, version]);

  const exercices = useMemo(() => (donnees ? exercicesProposes(donnees.parametres) : []), [donnees]);
  // Par défaut : l'exercice en cours, ou le dernier clôturé tant que l'exercice en cours est sans mouvement
  // (à-nouveaux seuls, juste après une clôture).
  const parDefaut = useMemo(() => {
    if (!donnees || exercices.length < 2) return exercices[0];
    return mouvements(donnees.ecritures, exercices[0].exercice).length === 0 ? exercices[1] : exercices[0];
  }, [donnees, exercices]);
  const choix = exercices.find((e) => e.annee === annee) ?? parDefaut;

  useEffect(() => {
    if (!choix) return;
    let actif = true;
    depot.lireN1(choix.annee)
      .then((valeurs) => { if (actif) setN1({ annee: choix.annee, valeurs }); })
      .catch(() => { if (actif) setErreurChargement('Impossible de lire les données. Rechargez la page.'); });
    return () => { actif = false; };
  }, [depot, version, choix?.annee]);

  const chiffreAffaires = useMemo(() => {
    if (!donnees || !choix) return 0;
    const cr = compteResultat(donnees.ecritures, donnees.comptes, choix.exercice);
    return cr.lignes.find((l) => l.code === 'XB')?.net ?? 0;
  }, [donnees, choix]);

  const systemeChoisi: Systeme = systeme ?? donnees?.parametres.systeme ?? 'SMT';
  const valeursN1 = n1 && choix && n1.annee === choix.annee ? n1.valeurs : null;
  const etats = useMemo(() => {
    if (!donnees || !choix) return null;
    const { ecritures, comptes, immobilisations, parametres } = donnees;
    return assemblerEtats(ecritures, comptes, immobilisations, parametres, choix.exercice, systemeChoisi, valeursN1 ?? undefined);
  }, [donnees, choix, systemeChoisi, valeursN1]);

  if (erreurChargement) return <p role="alert" className="carte erreur">{erreurChargement}</p>;
  if (!donnees || !choix || !etats) return <p className="chargement">Chargement…</p>;
  const { parametres } = donnees;
  const propose = proposerSysteme(chiffreAffaires, parametres);
  const onglets = ONGLETS[systemeChoisi];
  const ongletActif = onglets.find((o) => o.id === onglet) ?? onglets[0];
  const sections = sectionsEtats(etats);
  const saisieN1 = systemeChoisi === 'normal'
    && !n1Calculable(donnees.ecritures, choix.exercice, parametres.exercicesClotures, parametres.exercicesDates);

  let refus = '';
  try { verifierControles(etats.controles); } catch (e) { refus = messageErreur(e, ''); }
  const nomFichier = `comptes-annuels-${choix.annee}`;

  async function exporter(format: 'pdf' | 'xlsx') {
    setErreurExport('');
    try {
      if (format === 'xlsx') {
        telecharger(`${nomFichier}.xlsx`, exporterEtatsExcel(etats!));
      } else {
        const { exporterEtatsPdf } = await import('../export/etats-pdf');
        telecharger(`${nomFichier}.pdf`, await exporterEtatsPdf(etats!), 'application/pdf');
      }
    } catch (e) {
      setErreurExport(messageErreur(e, 'Export impossible. Réessayez.'));
    }
  }

  return (
    <div className="etats">
      <section className="carte formulaire">
        <div className="filtres">
          <label className="champ">
            <span>Exercice</span>
            <select value={choix.annee} onChange={(e) => { setAnnee(e.target.value); setErreurExport(''); }}>
              {exercices.map((e) => (
                <option key={e.annee} value={e.annee}>
                  {e.annee}{parametres.exercicesClotures.includes(e.annee) ? ' (clôturé)' : ' (en cours)'}
                </option>
              ))}
            </select>
          </label>
          <label className="champ">
            <span>Système</span>
            <select value={systemeChoisi} onChange={(e) => { setSysteme(e.target.value as Systeme); setErreurExport(''); }}>
              <option value="normal">Système normal</option>
              <option value="SMT">Système minimal de trésorerie (SMT)</option>
            </select>
          </label>
        </div>
        <p className="aide">
          Proposé : {LIBELLE_SYSTEME[propose]} — chiffre d'affaires HT de l'exercice {formaterMontant(chiffreAffaires)},
          seuil du SMT {formaterMontant(parametres.seuilSMT)}.
        </p>
        <p className="aide">
          Exercice du {formaterDate(choix.exercice.debut)} au {formaterDate(choix.exercice.fin)} — montants en FCFA.
        </p>
      </section>

      {!etats.cloture && <p className="mention" role="note">{PROVISOIRE}</p>}

      <BlocControles controles={etats.controles} />

      {saisieN1 && <SaisieN1 key={`${choix.annee}-${JSON.stringify(valeursN1)}`} annee={choix.annee} valeurs={valeursN1} />}

      <div role="tablist" className="onglets" aria-label="États financiers">
        {onglets.map((o) => (
          <button
            key={o.id} type="button" role="tab" id={`onglet-etat-${o.id}`}
            aria-selected={o.id === ongletActif.id} aria-controls="panneau-etats"
            className={o.id === ongletActif.id ? 'actif' : undefined}
            onClick={() => setOnglet(o.id)}
          >
            {o.libelle}
          </button>
        ))}
      </div>
      <section id="panneau-etats" role="tabpanel" aria-labelledby={`onglet-etat-${ongletActif.id}`} className="carte">
        <TableauxEtat sections={sections.filter((s) => ongletActif.feuilles.includes(s.feuille))} />
      </section>

      <section className="carte formulaire">
        <p className="mention">{AVERTISSEMENT}</p>
        <div className="actions">
          <button type="button" className="bouton" disabled={!!refus} onClick={() => exporter('pdf')}>Exporter en PDF</button>
          <button type="button" className="bouton" disabled={!!refus} onClick={() => exporter('xlsx')}>Exporter en Excel</button>
        </div>
        {refus && <p className="erreur multi-lignes" data-testid="refus-export">{refus}</p>}
        {erreurExport && <p role="alert" className="erreur multi-lignes">{erreurExport}</p>}
      </section>
    </div>
  );
}
