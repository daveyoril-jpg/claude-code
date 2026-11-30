import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { compteAmortissementParDefaut, cumulAmortissements, dotationExercice, idEcritureAcquisition } from '../domain/immobilisations';
import { formaterDate, formaterMontant, lireMontant } from '../domain/montant';
import type { Compte, Immobilisation, Parametres } from '../domain/types';
import { messageErreur } from './parametres/outils';

interface Donnees { biens: Immobilisation[]; parametres: Parametres; comptes: Compte[]; idsEcritures: Set<string> }

interface Saisie {
  /** Tiré une fois par formulaire : un double envoi réécrit le même bien. */
  id: string;
  /** Bien déjà enregistré (modification). */
  existant: boolean;
  libelle: string;
  compte: string;
  compteAmortissement: string;
  /** Le compte d'amortissement a été modifié à la main : il ne suit plus le compte du bien. */
  amortissementManuel: boolean;
  dateAcquisition: string;
  valeur: string;
  duree: string;
  dateSortie: string;
  acquisCetteAnnee: boolean;
  /** Identifiant du mode de paiement, ou '' pour une acquisition à crédit (481). */
  paiement: string;
}

const vide = (p: Parametres): Saisie => ({
  id: crypto.randomUUID(), existant: false, libelle: '', compte: '', compteAmortissement: '', amortissementManuel: false, dateAcquisition: '',
  valeur: '', duree: '', dateSortie: '', acquisCetteAnnee: false, paiement: p.modesPaiement[0]?.id ?? '',
});

const depuisBien = (i: Immobilisation, p: Parametres): Saisie => ({
  ...vide(p), id: i.id, existant: true, libelle: i.libelle, compte: i.compte, compteAmortissement: i.compteAmortissement,
  amortissementManuel: true, dateAcquisition: i.dateAcquisition, valeur: String(i.valeurOrigine),
  duree: String(i.dureeAnnees), dateSortie: i.dateSortie ?? '',
});

export function Immobilisations() {
  const depot = useDepot();
  const { version, rafraichir } = useVersion();
  const [donnees, setDonnees] = useState<Donnees | null>(null);
  const [saisie, setSaisie] = useState<Saisie | null>(null);
  const [erreur, setErreur] = useState('');
  const [erreurChargement, setErreurChargement] = useState('');
  const [enCours, setEnCours] = useState(false);
  const enCoursRef = useRef(false);

  useEffect(() => {
    let actif = true;
    Promise.all([depot.immobilisations(), depot.parametres(), depot.comptes(), depot.ecritures()]).then(([biens, parametres, comptes, ecritures]) => {
      if (!actif) return;
      setDonnees({
        biens: [...biens].sort((a, b) => a.dateAcquisition.localeCompare(b.dateAcquisition)),
        parametres, comptes, idsEcritures: new Set(ecritures.map((e) => e.id)),
      });
      setSaisie((s) => s ?? vide(parametres));
    }).catch(() => { if (actif) setErreurChargement('Impossible de lire les données. Rechargez la page.'); });
    return () => { actif = false; };
  }, [depot, version]);

  if (erreurChargement) return <p role="alert" className="carte erreur">{erreurChargement}</p>;
  if (!donnees || !saisie) return <p className="chargement">Chargement…</p>;
  const { biens, parametres, comptes, idsEcritures } = donnees;
  /** Une écriture d'acquisition existante suit le bien : l'option ne se propose plus. */
  const acquisitionEnregistree = saisie.existant && idsEcritures.has(idEcritureAcquisition(saisie.id));
  const { exercice } = parametres;
  const maj = (champs: Partial<Saisie>) => setSaisie({ ...saisie, ...champs });

  function changerCompte(compte: string) {
    maj(saisie!.amortissementManuel ? { compte } : { compte, compteAmortissement: compte ? compteAmortissementParDefaut(compte) : '' });
  }

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    if (enCoursRef.current) return;
    setErreur('');
    const s = saisie!;
    const valeur = lireMontant(s.valeur);
    const duree = Number(s.duree.trim());
    const bien: Immobilisation = {
      id: s.id,
      libelle: s.libelle.trim(),
      compte: s.compte.trim(),
      compteAmortissement: s.compteAmortissement.trim(),
      dateAcquisition: s.dateAcquisition,
      valeurOrigine: valeur ?? NaN,
      dureeAnnees: s.duree.trim() === '' ? NaN : duree,
      ...(s.dateSortie ? { dateSortie: s.dateSortie } : {}),
    };
    const acquisition = s.acquisCetteAnnee && !acquisitionEnregistree
      ? (s.paiement ? { modeId: s.paiement } : { aCredit: true }) : undefined;
    enCoursRef.current = true;
    setEnCours(true);
    try {
      await depot.enregistrerImmobilisation(bien, acquisition);
      setSaisie(vide(parametres));
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    } finally {
      enCoursRef.current = false;
      setEnCours(false);
    }
  }

  return (
    <div className="immobilisations">
      <section className="carte">
        <h2>Registre des immobilisations</h2>
        <p className="aide">Dotations de l'exercice du {formaterDate(exercice.debut)} au {formaterDate(exercice.fin)}.</p>
        {biens.length === 0 ? <p>Aucun bien enregistré.</p> : (
          <div className="tableau-defilant">
            <table>
              <thead>
                <tr>
                  <th>Libellé</th><th>Compte</th><th>Acquisition</th><th>Valeur</th><th>Durée</th>
                  <th>Dotation de l'exercice</th><th>Valeur nette</th><th />
                </tr>
              </thead>
              <tbody>
                {biens.map((i) => (
                  <tr key={i.id}>
                    <td>{i.libelle}{i.dateSortie ? ` (sorti le ${formaterDate(i.dateSortie)})` : ''}</td>
                    <td>{i.compte}</td>
                    <td>{formaterDate(i.dateAcquisition)}</td>
                    <td className="num">{formaterMontant(i.valeurOrigine)}</td>
                    <td className="num">{i.dureeAnnees} ans</td>
                    <td className="num">{formaterMontant(dotationExercice(i, exercice))}</td>
                    <td className="num">{formaterMontant(i.valeurOrigine - cumulAmortissements(i, exercice.fin))}</td>
                    <td>
                      <button type="button" className="bouton secondaire" aria-label={`Modifier ${i.libelle}`}
                        onClick={() => { setErreur(''); setSaisie(depuisBien(i, parametres)); }}>
                        Modifier
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <form className="carte formulaire" onSubmit={enregistrer} noValidate>
        <h2>{saisie.existant ? 'Modifier le bien' : 'Ajouter un bien'}</h2>
        <label className="champ">
          <span>Libellé</span>
          <input value={saisie.libelle} onChange={(e) => maj({ libelle: e.target.value })} />
        </label>
        <label className="champ">
          <span>Compte d'immobilisation</span>
          <input inputMode="numeric" list="comptes-immobilisation" value={saisie.compte} onChange={(e) => changerCompte(e.target.value)} />
        </label>
        <datalist id="comptes-immobilisation">
          {comptes.filter((c) => /^2[0-7]/.test(c.numero)).map((c) => <option key={c.numero} value={c.numero}>{c.libelle}</option>)}
        </datalist>
        <label className="champ">
          <span>Compte d'amortissement</span>
          <input inputMode="numeric" value={saisie.compteAmortissement}
            onChange={(e) => maj({ compteAmortissement: e.target.value, amortissementManuel: true })} />
        </label>
        <label className="champ">
          <span>Date d'acquisition</span>
          <input type="date" value={saisie.dateAcquisition} onChange={(e) => maj({ dateAcquisition: e.target.value })} />
        </label>
        <label className="champ">
          <span>Valeur d'origine (FCFA)</span>
          <input inputMode="numeric" value={saisie.valeur} onChange={(e) => maj({ valeur: e.target.value })} />
        </label>
        <label className="champ">
          <span>Durée (années)</span>
          <input inputMode="numeric" value={saisie.duree} onChange={(e) => maj({ duree: e.target.value })} />
        </label>
        <label className="champ">
          <span>Date de sortie (facultative)</span>
          <input type="date" value={saisie.dateSortie} onChange={(e) => maj({ dateSortie: e.target.value })} />
        </label>
        {acquisitionEnregistree ? (
          <p className="aide">L'écriture d'acquisition de ce bien est déjà enregistrée ; elle suit ses modifications.</p>
        ) : (
          <label className="choix-simple">
            <input type="checkbox" checked={saisie.acquisCetteAnnee} onChange={(e) => maj({ acquisCetteAnnee: e.target.checked })} />
            <span>Acquis cette année</span>
          </label>
        )}
        {saisie.acquisCetteAnnee && !acquisitionEnregistree && (
          <fieldset className="champ choix">
            <legend>Paiement de l'acquisition</legend>
            {parametres.modesPaiement.map((m) => (
              <label key={m.id}>
                <input type="radio" name="paiement" checked={saisie.paiement === m.id} onChange={() => maj({ paiement: m.id })} />
                {m.libelle}
              </label>
            ))}
            <label>
              <input type="radio" name="paiement" checked={saisie.paiement === ''} onChange={() => maj({ paiement: '' })} />
              À crédit
            </label>
          </fieldset>
        )}
        {erreur && <p role="alert" className="erreur">{erreur}</p>}
        <div className="actions">
          <button type="submit" className="bouton" disabled={enCours}>Enregistrer le bien</button>
          {saisie.existant && (
            <button type="button" className="bouton secondaire" onClick={() => { setErreur(''); setSaisie(vide(parametres)); }}>
              Annuler
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
