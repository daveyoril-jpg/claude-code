import { useEffect, useState, type ReactNode } from 'react';
import { useSync } from './SyncContext';
import type { Role } from '../sync/session';

export interface Route { chemin: string; titre: string }

export const ROUTES: Route[] = [
  { chemin: '/', titre: 'Accueil' },
  { chemin: '/saisir', titre: 'Saisir' },
  { chemin: '/operations', titre: 'Opérations' },
  { chemin: '/importer', titre: 'Importer' },
  { chemin: '/comptabilite', titre: 'Comptabilité' },
  { chemin: '/ouverture', titre: 'Ouverture' },
  { chemin: '/parametres', titre: 'Paramètres' },
  { chemin: '/compte', titre: 'Compte' },
  { chemin: '/immobilisations', titre: 'Immobilisations' },
  { chemin: '/cloture', titre: 'Clôture' },
  { chemin: '/etats', titre: 'États financiers' },
];

/** Entrées de la barre de navigation (les autres écrans sont accessibles depuis l'accueil). */
export const ENTREES_PRINCIPALES = ROUTES.slice(0, 5);

/** Écrans réservés au propriétaire et au comptable. */
const RESERVES = new Set(['/comptabilite', '/ouverture', '/parametres', '/immobilisations', '/cloture', '/etats']);

/** Un rôle null (pas d'officine en ligne) a accès à tout, comme au plan 1. */
export function accessible(chemin: string, role: Role | null): boolean {
  return role !== 'saisie' || !RESERVES.has(chemin);
}

export function cheminCourant(hash: string): string {
  const chemin = hash.replace(/^#/, '') || '/';
  return ROUTES.some((r) => r.chemin === chemin) ? chemin : '/';
}

export function useRoute(): string {
  const [chemin, setChemin] = useState(() => cheminCourant(window.location.hash));
  useEffect(() => {
    const maj = () => setChemin(cheminCourant(window.location.hash));
    window.addEventListener('hashchange', maj);
    maj();
    return () => window.removeEventListener('hashchange', maj);
  }, []);
  return chemin;
}

const ICONES: Record<string, string> = {
  '/': '⌂', '/saisir': '+', '/operations': '☰', '/importer': '⇩', '/comptabilite': '∑',
};

export function Navigation({ chemin }: { chemin: string }): ReactNode {
  const { role } = useSync();
  return (
    <nav className="navigation" aria-label="Navigation principale">
      {ENTREES_PRINCIPALES.filter((r) => accessible(r.chemin, role)).map((r) => (
        <a
          key={r.chemin}
          href={`#${r.chemin}`}
          className={r.chemin === chemin ? 'actif' : undefined}
          aria-current={r.chemin === chemin ? 'page' : undefined}
        >
          <span className="icone" aria-hidden="true">{ICONES[r.chemin]}</span>
          <span>{r.titre}</span>
        </a>
      ))}
    </nav>
  );
}
