import { useSync } from './SyncContext';

/** Indicateur de synchronisation de l'en-tête ; rien en mode local. */
export function EtatSync() {
  const { etat, enAttente, synchroniserMaintenant } = useSync();
  if (etat === 'local') return null;
  if (etat === 'erreur') {
    return (
      <button type="button" className="etat-sync erreur-sync" onClick={() => { synchroniserMaintenant(); }} title="Réessayer">
        Erreur de synchronisation
      </button>
    );
  }
  const texte = etat === 'synchronise' ? 'Synchronisé' : etat === 'hors_ligne' ? 'Hors ligne' : `En attente (${enAttente})`;
  return <span className={`etat-sync ${etat}`} role="status">{texte}</span>;
}
