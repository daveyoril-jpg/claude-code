import { useEffect, useMemo, useState } from 'react';
import { useDepot, useVersion } from './DepotContext';
import { lireClasseur, type Feuille } from '../import/lecture';
import { convertirLignes, devinerCorrespondance, type ChampImport, type Correspondance } from '../import/correspondance';
import { modeleSaisie } from '../export/excel';
import type { Categorie, Parametres } from '../domain/types';

const CHAMPS: [ChampImport, string][] = [
  ['date', 'Date'], ['libelle', 'Libellé'], ['type', 'Type'], ['categorie', 'Catégorie'], ['montant', 'Montant'],
  ['especes', 'Espèces'], ['airtel', 'Airtel Money'], ['banque', 'Banque'], ['fournisseur', 'Fournisseur'],
];

const cleCorrespondance = (entetes: string[]) => 'correspondance:' + entetes.join('|');

export function Importer() {
  const depot = useDepot();
  const { rafraichir } = useVersion();
  const [feuilles, setFeuilles] = useState<Feuille[]>([]);
  const [indexFeuille, setIndexFeuille] = useState(0);
  const [corr, setCorr] = useState<Correspondance>({});
  const [ref, setRef] = useState<{ categories: Categorie[]; parametres: Parametres; dejaImportees: Set<string> } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [erreursEcriture, setErreursEcriture] = useState<{ ligne: number; message: string }[]>([]);
  const [erreurFichier, setErreurFichier] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const feuille = feuilles[indexFeuille];
  const cleEntetes = feuille ? cleCorrespondance(feuille.entetes) : null;

  // Correspondance mémorisée pour ces en-têtes, sinon devinée.
  useEffect(() => {
    if (!feuille) return;
    let actif = true;
    const devinee = devinerCorrespondance(feuille.entetes);
    setCorr(devinee);
    depot.lireMeta<Correspondance>(cleCorrespondance(feuille.entetes)).then((m) => { if (actif && m) setCorr(m); });
    return () => { actif = false; };
  }, [depot, feuille]);

  // Données de référence (relues après chaque import pour détecter les doublons).
  const [versionRef, setVersionRef] = useState(0);
  useEffect(() => {
    let actif = true;
    Promise.all([depot.categories(), depot.parametres(), depot.empreintesImport()]).then(([categories, parametres, dejaImportees]) => {
      if (actif) setRef({ categories, parametres, dejaImportees });
    });
    return () => { actif = false; };
  }, [depot, versionRef]);

  const apercu = useMemo(
    () => (feuille && ref ? convertirLignes(feuille.lignes, corr, ref) : null),
    [feuille, ref, corr],
  );

  async function telechargerModele() {
    const donnees = modeleSaisie(await depot.categories());
    const blob = new Blob([donnees], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modele-officine.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function choisirFichier(fichier: File | undefined) {
    if (!fichier) return;
    setMessage(null);
    setErreursEcriture([]);
    setErreurFichier(null);
    try {
      const { feuilles: lues } = lireClasseur(await fichier.arrayBuffer());
      setFeuilles(lues);
      setIndexFeuille(0);
      if (lues.length === 0) setErreurFichier('Ce fichier ne contient aucune feuille.');
    } catch {
      setFeuilles([]);
      setErreurFichier('Impossible de lire ce fichier.');
    }
  }

  function changerChamp(champ: ChampImport, valeur: string) {
    setCorr((c) => {
      const suivante = { ...c };
      if (valeur === '') delete suivante[champ];
      else suivante[champ] = Number(valeur);
      return suivante;
    });
  }

  async function importer() {
    if (!apercu || !cleEntetes) return;
    setEnCours(true);
    const erreurs: { ligne: number; message: string }[] = [];
    let importees = 0;
    await depot.ecrireMeta(cleEntetes, corr);
    for (const [i, op] of apercu.valides.entries()) {
      try {
        await depot.ajouterOperation(op);
        importees++;
      } catch (e) {
        // Le numéro de ligne n'est pas porté par l'opération : on le retrouve par rang parmi les valides.
        erreurs.push({ ligne: ligneDeValide(i), message: e instanceof Error ? e.message : String(e) });
      }
    }
    setErreursEcriture(erreurs);
    setMessage(`${importees} opérations importées`);
    setEnCours(false);
    setVersionRef((v) => v + 1);
    rafraichir();
  }

  /** Numéro de ligne (en-tête = ligne 1) de la i-ème opération valide. */
  function ligneDeValide(i: number): number {
    if (!feuille || !ref) return i + 2;
    const exclues = new Set([...apercu!.erreurs.map((e) => e.ligne), ...apercu!.doublons]);
    let rang = -1;
    for (let k = 0; k < feuille.lignes.length; k++) {
      const ligne = k + 2;
      if (feuille.lignes[k].every((v) => v === null || v === undefined || String(v).trim() === '')) continue;
      if (exclues.has(ligne)) continue;
      if (++rang === i) return ligne;
    }
    return i + 2;
  }

  const n = apercu?.valides.length ?? 0;
  const k = apercu?.erreurs.length ?? 0;
  const d = apercu?.doublons.length ?? 0;

  return (
    <div className="importer">
      <section className="carte">
        <p>Préparez vos opérations dans un tableur, puis importez-les ici.</p>
        <button type="button" className="bouton secondaire" onClick={telechargerModele}>Télécharger le modèle</button>
      </section>

      <section className="carte">
        <label className="champ">
          <span>Fichier Excel ou CSV</span>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => choisirFichier(e.target.files?.[0])} />
        </label>
        {erreurFichier && <p role="alert" className="erreur">{erreurFichier}</p>}
      </section>

      {feuille && (
        <section className="carte">
          {feuilles.length > 1 && (
            <label className="champ">
              <span>Feuille</span>
              <select value={indexFeuille} onChange={(e) => setIndexFeuille(Number(e.target.value))}>
                {feuilles.map((f, i) => <option key={i} value={i}>{f.nom}</option>)}
              </select>
            </label>
          )}
          <h2>Correspondance des colonnes</h2>
          <div className="correspondance">
            {CHAMPS.map(([champ, libelle]) => (
              <label key={champ} className="champ">
                <span>{libelle}</span>
                <select value={corr[champ] === undefined ? '' : String(corr[champ])} onChange={(e) => changerChamp(champ, e.target.value)}>
                  <option value="">(aucune colonne)</option>
                  {feuille.entetes.map((h, i) => <option key={i} value={i}>{h || `Colonne ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>
        </section>
      )}

      {apercu && (
        <section className="carte" aria-live="polite">
          <h2>Aperçu</h2>
          <p>{n} opérations valides</p>
          {k > 0 && (
            <div>
              <p className="erreur">{k} lignes en erreur (lignes {apercu.erreurs.map((e) => e.ligne).join(', ')})</p>
              <ul>{apercu.erreurs.map((e) => <li key={e.ligne}>Ligne {e.ligne} : {e.message}</li>)}</ul>
            </div>
          )}
          {d > 0 && <p>{d} doublons ignorés</p>}
          <button type="button" className="bouton" disabled={n === 0 || enCours} onClick={importer}>
            Importer {n} opérations
          </button>
        </section>
      )}

      {message && (
        <section className="carte" role="status">
          <p>{message}</p>
          {erreursEcriture.length > 0 && (
            <ul className="erreur">
              {erreursEcriture.map((e) => <li key={e.ligne}>Ligne {e.ligne} : {e.message}</li>)}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
