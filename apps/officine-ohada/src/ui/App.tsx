import type { ReactNode } from 'react';
import { Accueil } from './Accueil';
import { Navigation, ROUTES, useRoute } from './navigation';
import './styles.css';

/** Écran provisoire, remplacé par les vrais écrans (tâches 10 à 12). */
export function EnConstruction({ titre }: { titre: string }) {
  return <p className="carte">La page « {titre} » est en construction.</p>;
}

export function App() {
  const chemin = useRoute();
  const route = ROUTES.find((r) => r.chemin === chemin)!;
  const contenu: ReactNode = chemin === '/' ? <Accueil /> : <EnConstruction titre={route.titre} />;
  return (
    <div className="coque">
      <Navigation chemin={chemin} />
      <main className="contenu">
        <h1>{route.titre}</h1>
        {contenu}
      </main>
    </div>
  );
}
