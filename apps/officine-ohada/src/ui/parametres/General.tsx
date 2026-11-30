import { useEffect, useState, type FormEvent } from 'react';
import { useDepot, useVersion } from '../DepotContext';
import { formaterMontant, lireDate, lireMontant, type Montant } from '../../domain/montant';
import { proposerSysteme } from '../../domain/parametres';
import type { Identite, Parametres } from '../../domain/types';
import { messageErreur } from './outils';

interface Props { parametres: Parametres; caHT: Montant }

const CHAMPS_IDENTITE: { cle: keyof Identite; libelle: string }[] = [
  { cle: 'raisonSociale', libelle: 'Raison sociale' },
  { cle: 'nif', libelle: 'NIF' },
  { cle: 'rccm', libelle: 'RCCM' },
  { cle: 'adresse', libelle: 'Adresse' },
  { cle: 'ville', libelle: 'Ville' },
  { cle: 'exploitant', libelle: "Nom de l'exploitant" },
];

export function General({ parametres, caHT }: Props) {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [forme, setForme] = useState(parametres.forme);
  const [regime, setRegime] = useState(parametres.regime);
  const [systeme, setSysteme] = useState(parametres.systeme);
  const [seuil, setSeuil] = useState(String(parametres.seuilSMT));
  const [taux, setTaux] = useState(String(parametres.tauxTVA));
  const [statutMedicaments, setStatutMedicaments] = useState(parametres.tvaMedicaments.statut);
  const [aVerifier, setAVerifier] = useState(parametres.tvaMedicaments.aVerifier);
  const [source, setSource] = useState(parametres.tvaMedicaments.source);
  const [debut, setDebut] = useState(parametres.exercice.debut);
  const [fin, setFin] = useState(parametres.exercice.fin);
  const [identite, setIdentite] = useState(parametres.identite);
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');

  const signature = JSON.stringify([
    parametres.forme, parametres.regime, parametres.systeme, parametres.seuilSMT, parametres.tauxTVA,
    parametres.tvaMedicaments, parametres.exercice, parametres.identite,
  ]);
  // Ne réinitialise le formulaire que si les valeurs enregistrées ont réellement changé.
  useEffect(() => {
    setForme(parametres.forme);
    setRegime(parametres.regime);
    setSysteme(parametres.systeme);
    setSeuil(String(parametres.seuilSMT));
    setTaux(String(parametres.tauxTVA));
    setStatutMedicaments(parametres.tvaMedicaments.statut);
    setAVerifier(parametres.tvaMedicaments.aVerifier);
    setSource(parametres.tvaMedicaments.source);
    setDebut(parametres.exercice.debut);
    setFin(parametres.exercice.fin);
    setIdentite(parametres.identite);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const seuilLu = lireMontant(seuil);
  const proposition = seuilLu === null ? null : proposerSysteme(caHT, { ...parametres, seuilSMT: seuilLu });

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    setErreur('');
    setMessage('');
    const seuilSMT = lireMontant(seuil);
    if (seuilSMT === null || seuilSMT < 0) return setErreur('Le seuil du SMT doit être un montant entier.');
    const tauxTVA = Number(taux.replace(',', '.'));
    if (taux.trim() === '' || !Number.isFinite(tauxTVA) || tauxTVA < 0 || tauxTVA > 100) {
      return setErreur('Le taux de TVA doit être un nombre entre 0 et 100.');
    }
    const d = lireDate(debut);
    const f = lireDate(fin);
    if (!d || !f || d > f) return setErreur("Indiquez un exercice valide (début avant fin).");
    const saisie = { ...identite };
    for (const { cle } of CHAMPS_IDENTITE) saisie[cle] = saisie[cle].trim();
    try {
      const courants = await depot.parametres();
      await depot.enregistrerParametres({
        ...courants,
        forme, regime, systeme, seuilSMT, tauxTVA,
        tvaMedicaments: { statut: statutMedicaments, aVerifier, source: source.trim() },
        exercice: { debut: d, fin: f },
        identite: saisie,
      });
      setMessage('Paramètres enregistrés');
      rafraichir();
    } catch (err) {
      setErreur(messageErreur(err));
    }
  }

  return (
    <form className="carte formulaire" onSubmit={enregistrer} noValidate>
      <h2>Identité de l'officine</h2>
      <p className="aide">Reprise en en-tête des états financiers exportés.</p>
      {CHAMPS_IDENTITE.map(({ cle, libelle }) => (
        <label className="champ" key={cle}>
          <span>{libelle}</span>
          <input type="text" value={identite[cle]} onChange={(e) => setIdentite({ ...identite, [cle]: e.target.value })} />
        </label>
      ))}

      <h2>Entreprise et fiscalité</h2>
      <label className="champ">
        <span>Forme juridique</span>
        <select value={forme} onChange={(e) => setForme(e.target.value as Parametres['forme'])}>
          <option value="entreprise_individuelle">Entreprise individuelle</option>
          <option value="societe">Société</option>
        </select>
      </label>
      <label className="champ">
        <span>Régime fiscal</span>
        <select value={regime} onChange={(e) => setRegime(e.target.value as Parametres['regime'])}>
          <option value="reel_simplifie">Réel simplifié</option>
          <option value="reel_normal">Réel normal</option>
          <option value="autre">Autre</option>
        </select>
      </label>
      <label className="champ">
        <span>Système comptable</span>
        <select value={systeme} onChange={(e) => setSysteme(e.target.value as Parametres['systeme'])}>
          <option value="SMT">Système minimal de trésorerie (SMT)</option>
          <option value="normal">Système normal</option>
        </select>
      </label>
      <label className="champ">
        <span>Seuil du SMT (CA HT, FCFA)</span>
        <input type="text" inputMode="numeric" value={seuil} onChange={(e) => setSeuil(e.target.value)} />
      </label>
      <p className="aide" aria-live="polite">
        {proposition
          ? `Proposition : ${proposition === 'SMT' ? 'SMT' : 'système normal'} — CA HT de l'exercice : ${formaterMontant(caHT)}`
          : `CA HT de l'exercice : ${formaterMontant(caHT)}`}
      </p>

      <h2>TVA</h2>
      <label className="champ">
        <span>Taux de TVA (%)</span>
        <input type="text" inputMode="decimal" value={taux} onChange={(e) => setTaux(e.target.value)} />
      </label>
      <label className="champ">
        <span>Statut TVA des médicaments</span>
        <select value={statutMedicaments} onChange={(e) => setStatutMedicaments(e.target.value as Parametres['tvaMedicaments']['statut'])}>
          <option value="exonere">Exonéré</option>
          <option value="taxable">Taxable</option>
        </select>
      </label>
      {aVerifier && <p className="mention">Statut à vérifier auprès de l'administration fiscale.</p>}
      <label className="choix-simple">
        <input type="checkbox" checked={!aVerifier} onChange={(e) => setAVerifier(!e.target.checked)} /> Statut confirmé
      </label>
      <label className="champ">
        <span>Source</span>
        <input type="text" value={source} onChange={(e) => setSource(e.target.value)} />
      </label>

      <h2>Exercice</h2>
      <label className="champ"><span>Début de l'exercice</span><input type="date" value={debut} onChange={(e) => setDebut(e.target.value)} /></label>
      <label className="champ"><span>Fin de l'exercice</span><input type="date" value={fin} onChange={(e) => setFin(e.target.value)} /></label>

      {erreur && <p role="alert" className="erreur">{erreur}</p>}
      {message && <p role="status" className="succes">{message}</p>}
      <div className="actions"><button type="submit" className="bouton">Enregistrer les paramètres</button></div>
    </form>
  );
}
