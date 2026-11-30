import type { ReactNode } from 'react';
import { Accueil } from './Accueil';
import { Operations } from './Operations';
import { Saisir } from './Saisir';
import { Importer } from './Importer';
import { Comptabilite } from './Comptabilite';
import { Ouverture } from './Ouverture';
import { Parametres } from './Parametres';
import { Compte } from './Compte';
import { Immobilisations } from './Immobilisations';
import { Cloture } from './Cloture';
import { Etats } from './Etats';
import { EtatSync } from './EtatSync';
import { accessible, Navigation, ROUTES, useRoute } from './navigation';
import { useSync } from './SyncContext';
import './styles.css';

/** Écran provisoire, remplacé par les vrais écrans (tâches 10 à 12). */
export function EnConstruction({ titre }: { titre: string }) {
  return <p className="carte">La page « {titre} » est en construction.</p>;
}

export function App() {
  const chemin = useRoute();
  const { role } = useSync();
  const route = ROUTES.find((r) => r.chemin === chemin)!;
  const contenu: ReactNode =
    !accessible(chemin, role) ? <p className="carte" role="alert">Accès réservé au propriétaire et au comptable</p>
    : chemin === '/' ? <Accueil />
    : chemin === '/saisir' ? <Saisir />
    : chemin === '/operations' ? <Operations />
    : chemin === '/importer' ? <Importer />
    : chemin === '/comptabilite' ? <Comptabilite />
    : chemin === '/ouverture' ? <Ouverture />
    : chemin === '/parametres' ? <Parametres />
    : chemin === '/compte' ? <Compte />
    : chemin === '/immobilisations' ? <Immobilisations />
    : chemin === '/cloture' ? <Cloture />
    : chemin === '/etats' ? <Etats />
    : <EnConstruction titre={route.titre} />;
  return (
    <div className="coque">
      <Navigation chemin={chemin} />
      <main className="contenu">
        <header className="entete">
          <h1>{route.titre}</h1>
          <EtatSync />
        </header>
        {contenu}
      </main>
    </div>
  );
}
