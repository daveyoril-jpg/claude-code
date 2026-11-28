import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Depot } from '../data/depot';

interface ValeurDepot {
  depot: Depot;
  /** Incrémenté après chaque écriture pour que les écrans relisent les données. */
  version: number;
  rafraichir: () => void;
  /** Stockage protégé du nettoyage automatique du navigateur ; null tant qu'inconnu ou sans API. */
  stockagePersistant: boolean | null;
}

/** Demande un stockage persistant (échecs ignorés) puis renvoie l'état obtenu, ou null si l'API manque. */
async function demanderStockagePersistant(): Promise<boolean | null> {
  const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
  try { await storage?.persist?.(); } catch { /* refus ou API indisponible : sans conséquence */ }
  try {
    const persiste = await storage?.persisted?.();
    return typeof persiste === 'boolean' ? persiste : null;
  } catch {
    return null;
  }
}

const Contexte = createContext<ValeurDepot | null>(null);

export function DepotProvider({ nom, children }: { nom?: string; children: ReactNode }) {
  const [depot, setDepot] = useState<Depot | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [stockagePersistant, setStockagePersistant] = useState<boolean | null>(null);
  const rafraichir = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let actif = true;
    Depot.ouvrir(nom)
      .then((d) => {
        if (!actif) return;
        setDepot(d);
        demanderStockagePersistant().then((p) => { if (actif) setStockagePersistant(p); });
      })
      .catch(() => { if (actif) setErreur('Impossible d\'ouvrir les données de l\'application.'); });
    return () => { actif = false; };
  }, [nom]);

  const valeur = useMemo(
    () => (depot ? { depot, version, rafraichir, stockagePersistant } : null),
    [depot, version, rafraichir, stockagePersistant],
  );

  if (erreur) return <p role="alert" className="chargement">{erreur}</p>;
  if (!valeur) return <p className="chargement">Chargement…</p>;
  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>;
}

function utiliserValeur(): ValeurDepot {
  const v = useContext(Contexte);
  if (!v) throw new Error('useDepot doit être utilisé dans un DepotProvider.');
  return v;
}

export function useDepot(): Depot {
  return utiliserValeur().depot;
}

export function useVersion(): { version: number; rafraichir: () => void } {
  const { version, rafraichir } = utiliserValeur();
  return { version, rafraichir };
}

export function useStockagePersistant(): boolean | null {
  return utiliserValeur().stockagePersistant;
}
