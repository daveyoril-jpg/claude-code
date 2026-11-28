import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useDepot, useVersion } from './DepotContext';
import type { RefusEnregistre } from '../data/depot';
import { configSupabase } from '../sync/config';
import type { ServeurDistant } from '../sync/serveur';
import { ErreurReseau } from '../sync/serveur-memoire';
import { creerClient, ServeurSupabase, type ClientSupabase } from '../sync/serveur-supabase';
import { lireSession, seDeconnecter, type Role, type Session } from '../sync/session';
import { synchroniser } from '../sync/synchroniser';

export type EtatSynchronisation = 'local' | 'synchronise' | 'en_attente' | 'hors_ligne' | 'erreur';

export interface ValeurSync {
  etat: EtatSynchronisation;
  /** Enregistrements distincts en attente d'envoi. */
  enAttente: number;
  /**
   * Rôle dans l'officine de cet appareil : celui de la session, sinon le dernier connu sur l'appareil,
   * sinon 'saisie' (le plus restreint). null seulement sans officine (tout est permis, comme au plan 1).
   */
  role: Role | null;
  synchroniserMaintenant(): Promise<void>;
  /** Synchronisation en ligne configurée (sinon les données restent sur l'appareil). */
  enLigne: boolean;
  client: ClientSupabase | null;
  session: Session | null;
  officineId: string | null;
  /** Message de la dernière erreur de synchronisation (hors réseau). */
  erreur: string | null;
  /** Modifications refusées par le serveur, pas encore vues (« J'ai compris »). */
  refus: RefusEnregistre[];
  effacerRefus(): Promise<void>;
  actualiserSession(): Promise<void>;
  /**
   * Associe l'appareil à l'officine puis synchronise ; `premierEnvoi` (création) met d'abord tout le contenu
   * local en file, sinon (adhésion) les réglages locaux sont remis par défaut et la file vidée.
   */
  rattacherOfficine(id: string, premierEnvoi: boolean): Promise<void>;
  /** Retire les données de l'officine de l'appareil (refusé si la file n'est pas vide) et repasse en mode local. */
  detacherOfficine(): Promise<void>;
  deconnecter(): Promise<void>;
}

const sansEffet = async () => {};

/** Valeur hors SyncProvider : mode local du plan 1. */
const LOCAL: ValeurSync = {
  etat: 'local', enAttente: 0, role: null, synchroniserMaintenant: sansEffet,
  enLigne: false, client: null, session: null, officineId: null, erreur: null, refus: [], effacerRefus: sansEffet,
  actualiserSession: sansEffet, rattacherOfficine: sansEffet, detacherOfficine: sansEffet, deconnecter: sansEffet,
};

const Contexte = createContext<ValeurSync>(LOCAL);

const CLE_OFFICINE = 'officineId';
const CLE_ROLE = 'roleOfficine';
/** Dernière session connue, pour garder le rôle au démarrage hors ligne. */
const CLE_SESSION = 'officine-ohada:session';

function sessionEnCache(): Session | null {
  try {
    const brut = localStorage.getItem(CLE_SESSION);
    return brut ? (JSON.parse(brut) as Session) : null;
  } catch {
    return null;
  }
}

function mettreEnCache(session: Session | null): void {
  try {
    if (session?.utilisateur) localStorage.setItem(CLE_SESSION, JSON.stringify(session));
    else localStorage.removeItem(CLE_SESSION);
  } catch { /* stockage indisponible : sans conséquence */ }
}

interface Props {
  children: ReactNode;
  /** Pour les tests : serveur, client et session injectés au lieu de la configuration Supabase. */
  serveur?: ServeurDistant;
  client?: ClientSupabase;
  session?: Session;
  intervalleMs?: number;
  antiRebondMs?: number;
}

type Resultat = 'ok' | 'hors_ligne' | 'erreur';

export function SyncProvider({ children, intervalleMs = 60000, antiRebondMs = 2000, ...injecte }: Props) {
  const depot = useDepot();
  const { version, rafraichir } = useVersion();
  const [{ client, serveur, sessionInitiale }] = useState(() => {
    const config = injecte.serveur || injecte.client ? null : configSupabase();
    const c = injecte.client ?? (config ? creerClient(config) : null);
    const s = injecte.serveur ?? (c ? new ServeurSupabase(c) : null);
    return { client: c, serveur: s, sessionInitiale: injecte.session ?? (s ? sessionEnCache() : null) };
  });
  const [session, setSession] = useState<Session | null>(sessionInitiale);
  const [officineId, setOfficineId] = useState<string | null | undefined>(serveur ? undefined : null);
  const [roleMemorise, setRoleMemorise] = useState<Role | null>(null);
  const [enAttente, setEnAttente] = useState(0);
  const [resultat, setResultat] = useState<Resultat | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [refus, setRefus] = useState<RefusEnregistre[]>([]);

  const actif = !!serveur && !!session?.utilisateur && !!officineId;
  // Valeurs courantes pour les synchronisations lancées par minuterie ou événement.
  const courant = useRef({ actif, officineId });
  courant.current = { actif, officineId };
  const enCours = useRef<Promise<void> | null>(null);
  const relancer = useRef(false);

  const compter = useCallback(async () => {
    const file = await depot.fileSync();
    const n = new Set(file.map((e) => `${e.table}\u0000${e.cle}`)).size;
    setEnAttente(n);
    return n;
  }, [depot]);

  const lireRefus = useCallback(async () => setRefus(await depot.refusSync()), [depot]);

  const unPassage = useCallback(async () => {
    const { actif: estActif, officineId: id } = courant.current;
    if (!estActif || !serveur || !id) return;
    try {
      const { recus, refuses } = await synchroniser(depot, serveur, id);
      setResultat('ok');
      setErreur(null);
      if (refuses > 0) await lireRefus();
      if (recus > 0 || refuses > 0) rafraichir();
    } catch (e) {
      if (e instanceof ErreurReseau) setResultat('hors_ligne');
      else {
        setResultat('erreur');
        setErreur(e instanceof Error ? e.message : String(e));
      }
    }
    await compter();
  }, [depot, serveur, rafraichir, compter, lireRefus]);

  /** Jamais deux synchronisations en parallèle : une demande pendant un passage en relance un après. */
  const lancer = useCallback((): Promise<void> => {
    if (enCours.current) {
      relancer.current = true;
      return enCours.current;
    }
    const p = (async () => {
      do {
        relancer.current = false;
        await unPassage();
      } while (relancer.current);
    })().finally(() => { enCours.current = null; });
    enCours.current = p;
    return p;
  }, [unPassage]);

  useEffect(() => {
    if (!serveur) return;
    let vivant = true;
    Promise.all([depot.lireMeta<string>(CLE_OFFICINE), depot.lireMeta<Role>(CLE_ROLE), depot.refusSync()]).then(([id, r, liste]) => {
      if (!vivant) return;
      setRoleMemorise(r ?? null);
      setRefus(liste);
      setOfficineId(id ?? null);
    });
    return () => { vivant = false; };
  }, [depot, serveur]);

  const lireEtGarderSession = useCallback(async () => {
    if (!client) return;
    const s = await lireSession(client);
    setSession(s);
    mettreEnCache(s);
  }, [client]);

  const actualiserSession = useCallback(async () => {
    try {
      await lireEtGarderSession();
    } catch (e) {
      // Hors ligne : on garde la dernière session connue.
      if (!(e instanceof ErreurReseau)) throw e;
    }
  }, [lireEtGarderSession]);

  const roleSession = (officineId && session?.officines.find((o) => o.id === officineId)?.role) || null;
  // Le rôle lu en session est mémorisé sur l'appareil, pour rester restreint une fois déconnecté.
  useEffect(() => {
    if (!officineId || !roleSession || roleSession === roleMemorise) return;
    setRoleMemorise(roleSession);
    depot.ecrireMeta(CLE_ROLE, roleSession).catch(() => {});
  }, [depot, officineId, roleSession, roleMemorise]);

  useEffect(() => {
    if (client && !injecte.session) actualiserSession().catch(() => {});
  }, []); // une seule lecture au démarrage

  // Au démarrage (ou dès que l'appareil est rattaché), toutes les `intervalleMs`, et au retour du réseau.
  useEffect(() => {
    if (!actif) return;
    lancer();
    const minuterie = setInterval(lancer, intervalleMs);
    const enLigne = () => { lancer(); };
    window.addEventListener('online', enLigne);
    return () => {
      clearInterval(minuterie);
      window.removeEventListener('online', enLigne);
    };
  }, [actif, lancer, intervalleMs]);

  // Après chaque écriture locale (anti-rebond). Une version due à des changements reçus
  // ne met rien en file : la file vide évite de boucler.
  useEffect(() => {
    if (!actif) return;
    let minuterie: ReturnType<typeof setTimeout> | undefined;
    let vivant = true;
    compter().then((n) => {
      if (vivant && n > 0) minuterie = setTimeout(lancer, antiRebondMs);
    });
    return () => {
      vivant = false;
      clearTimeout(minuterie);
    };
  }, [actif, version, compter, lancer, antiRebondMs]);

  const rattacherOfficine = useCallback(async (id: string, premierEnvoi: boolean) => {
    // La session (et donc le rôle) d'abord : l'appareil n'est rattaché que si elle a pu être lue.
    await lireEtGarderSession();
    await depot.ecrireMeta(CLE_OFFICINE, id);
    // Créer : tout le contenu local part. Rejoindre : réglages par défaut, ceux de l'officine l'emportent.
    // Avant tout passage : la synchronisation ne démarre qu'avec setOfficineId ci-dessous.
    if (premierEnvoi) await depot.toutMettreEnFile();
    else await depot.preparerAdhesion();
    courant.current = { actif: true, officineId: id };
    setOfficineId(id);
    await lancer();
  }, [depot, lireEtGarderSession, lancer]);

  const detacherOfficine = useCallback(async () => {
    await depot.detacherOfficine();
    courant.current = { actif: false, officineId: null };
    setOfficineId(null);
    setRoleMemorise(null);
    setResultat(null);
    setErreur(null);
    setRefus([]);
    setEnAttente(0);
    rafraichir();
  }, [depot, rafraichir]);

  const effacerRefus = useCallback(async () => {
    await depot.effacerRefus();
    setRefus([]);
  }, [depot]);

  const deconnecter = useCallback(async () => {
    if (client) await seDeconnecter(client);
    const s: Session = { utilisateur: null, officines: [] };
    setSession(s);
    mettreEnCache(s);
    setResultat(null);
  }, [client]);

  const role: Role | null = officineId ? roleSession ?? roleMemorise ?? 'saisie' : null;
  const etat: EtatSynchronisation = !actif ? 'local'
    : resultat === 'hors_ligne' ? 'hors_ligne'
    : resultat === 'erreur' ? 'erreur'
    : enAttente > 0 ? 'en_attente'
    : 'synchronise';

  const valeur = useMemo<ValeurSync>(() => ({
    etat, enAttente, role, synchroniserMaintenant: lancer,
    enLigne: !!serveur, client, session, officineId: officineId ?? null, erreur, refus, effacerRefus,
    actualiserSession, rattacherOfficine, detacherOfficine, deconnecter,
  }), [etat, enAttente, role, lancer, serveur, client, session, officineId, erreur, refus, effacerRefus,
    actualiserSession, rattacherOfficine, detacherOfficine, deconnecter]);

  // Le rôle dépend de l'officine mémorisée : on attend sa lecture pour ne rien montrer de réservé.
  if (officineId === undefined) return <p className="chargement">Chargement…</p>;
  return <Contexte.Provider value={valeur}>{children}</Contexte.Provider>;
}

export function useSync(): ValeurSync {
  return useContext(Contexte);
}
