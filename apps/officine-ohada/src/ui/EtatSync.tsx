import { useSync } from './SyncContext';

/** « 1 modification refusée », « 2 modifications refusées ». */
export function texteRefus(n: number): string {
  return n > 1 ? `${n} modifications refusées` : `${n} modification refusée`;
}

/** Indicateur de synchronisation de l'en-tête ; rien en mode local. */
export function EtatSync() {
  const { etat, enAttente, refus, synchroniserMaintenant } = useSync();
  if (etat === 'local') return null;
  const signalRefus = refus.length > 0 && (
    <a className="etat-sync erreur-sync" href="#/compte">{texteRefus(refus.length)}</a>
  );
  if (etat === 'erreur') {
    return (
      <>
        <button type="button" className="etat-sync erreur-sync" onClick={() => { synchroniserMaintenant(); }} title="Réessayer">
          Erreur de synchronisation
        </button>
        {signalRefus}
      </>
    );
  }
  const texte = etat === 'synchronise' ? 'Synchronisé' : etat === 'hors_ligne' ? 'Hors ligne' : `En attente (${enAttente})`;
  return (
    <>
      <span className={`etat-sync ${etat}`} role="status">{texte}</span>
      {signalRefus}
    </>
  );
}
