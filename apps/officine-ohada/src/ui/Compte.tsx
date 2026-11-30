import { useEffect, useState, type FormEvent } from 'react';
import { useDepot } from './DepotContext';
import { useSync } from './SyncContext';
import { EtatSync, texteRefus } from './EtatSync';
import { ErreurSaisie } from '../domain/ecritures';
import { ErreurReseau } from '../sync/serveur-memoire';
import type { NomTable } from '../sync/horloge';
import type { MotifRefus } from '../sync/serveur';
import {
  creerCompte, creerInvitation, creerOfficine, listerMembres, rejoindreOfficine, seConnecter, type Role,
} from '../sync/session';

const LIBELLES_ROLES: Record<Role, string> = {
  proprietaire: 'Propriétaire',
  comptable: 'Comptable',
  saisie: 'Saisie',
};

const LIBELLES_TABLES: Record<NomTable, string> = {
  operations: 'Opération',
  ecritures: 'Écriture',
  parametres: 'Paramètres',
  comptes: 'Compte',
  categories: 'Catégorie',
  immobilisations: 'Immobilisation',
  meta: 'Clôture',
};

const LIBELLES_MOTIFS: Record<MotifRefus, string> = {
  periode_cloturee: 'période clôturée',
  role_insuffisant: 'rôle insuffisant',
  changement_invalide: 'données invalides',
};

const REFUS_REJOINDRE = 'Cet appareil contient déjà des données. Rejoignez l\'officine depuis un appareil vide ou après une sauvegarde.';

function message(e: unknown): string {
  if (e instanceof ErreurSaisie) return e.message;
  if (e instanceof ErreurReseau) return 'Réseau indisponible. Réessayez quand l\'appareil est connecté.';
  return 'Une erreur est survenue. Réessayez.';
}

/** Exécute une action du formulaire ; renvoie un message d'erreur ou null. */
function useAction() {
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const executer = async (fn: () => Promise<void>) => {
    setOccupe(true);
    setErreur(null);
    try {
      await fn();
    } catch (e) {
      setErreur(message(e));
    } finally {
      setOccupe(false);
    }
  };
  return { occupe, erreur, setErreur, executer };
}

export function Compte() {
  const sync = useSync();
  if (!sync.enLigne) {
    return (
      <section className="carte">
        <p className="aide">Les données restent sur cet appareil.</p>
        <p className="aide">La synchronisation en ligne n'est pas configurée : pensez aux sauvegardes (Paramètres → Sauvegarde).</p>
      </section>
    );
  }
  if (!sync.session?.utilisateur) {
    return (
      <div className="parametres">
        <RefusSync />
        <Connexion />
        {sync.officineId && <Detacher />}
      </div>
    );
  }
  if (!sync.officineId) return <ChoixOfficine />;
  return <MonOfficine />;
}

function Connexion() {
  const { client, actualiserSession } = useSync();
  const [email, setEmail] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  const { occupe, erreur, executer } = useAction();

  const connecter = (e: FormEvent) => {
    e.preventDefault();
    if (!client) return;
    executer(async () => {
      await seConnecter(client, email.trim(), motDePasse);
      await actualiserSession();
    });
  };
  const inscrire = () => {
    if (!client) return;
    setInfo(null);
    executer(async () => {
      await creerCompte(client, email.trim(), motDePasse);
      await actualiserSession();
      setInfo('Compte créé. Si un e-mail de confirmation vous est envoyé, validez-le puis connectez-vous.');
    });
  };

  return (
    <form className="formulaire carte" onSubmit={connecter}>
      <p className="aide">Connectez-vous pour partager les données de l'officine entre plusieurs appareils.</p>
      <label className="champ">
        <span>E-mail</span>
        <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <label className="champ">
        <span>Mot de passe</span>
        <input type="password" autoComplete="current-password" required value={motDePasse} onChange={(e) => setMotDePasse(e.target.value)} />
      </label>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      {info && <p className="succes">{info}</p>}
      <div className="actions">
        <button className="bouton" type="submit" disabled={occupe}>Se connecter</button>
        <button className="bouton secondaire" type="button" disabled={occupe} onClick={inscrire}>Créer un compte</button>
      </div>
    </form>
  );
}

function EnTeteSession() {
  const { session, deconnecter } = useSync();
  const { occupe, erreur, executer } = useAction();
  return (
    <section className="carte formulaire">
      <p className="aide">Connecté : {session?.utilisateur?.email}</p>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      <div className="actions">
        <button className="bouton secondaire" type="button" disabled={occupe} onClick={() => executer(deconnecter)}>
          Se déconnecter
        </button>
      </div>
      <p className="aide">Les données de cet appareil sont conservées après la déconnexion.</p>
    </section>
  );
}

function ChoixOfficine() {
  const depot = useDepot();
  const { client, session, rattacherOfficine } = useSync();
  const [nom, setNom] = useState('Ma pharmacie');
  const [code, setCode] = useState('');
  const creation = useAction();
  const adhesion = useAction();

  /** Rejoindre suppose un appareil vide : ses données ne doivent pas se mêler à celles de l'officine. */
  const verifierVide = async () => {
    if (!(await depot.estVide())) throw new ErreurSaisie(REFUS_REJOINDRE);
  };

  const creer = (e: FormEvent) => {
    e.preventDefault();
    if (!client) return;
    creation.executer(async () => {
      if (!nom.trim()) throw new ErreurSaisie('Indiquez le nom de l\'officine');
      const id = await creerOfficine(client, nom.trim());
      await rattacherOfficine(id, true);
    });
  };
  const rejoindre = (e: FormEvent) => {
    e.preventDefault();
    if (!client) return;
    adhesion.executer(async () => {
      await verifierVide();
      const id = await rejoindreOfficine(client, code.trim().toUpperCase());
      await rattacherOfficine(id, false);
    });
  };
  const utiliser = (id: string) => adhesion.executer(async () => {
    await verifierVide();
    await rattacherOfficine(id, false);
  });

  return (
    <div className="parametres">
      <EnTeteSession />
      {session && session.officines.length > 0 && (
        <section className="carte">
          <h2>Vos officines</h2>
          <ul className="liste-simple">
            {session.officines.map((o) => (
              <li key={o.id}>
                <span>{o.nom} ({LIBELLES_ROLES[o.role]})</span>
                <button className="bouton secondaire" type="button" disabled={adhesion.occupe} onClick={() => utiliser(o.id)}>
                  Utiliser sur cet appareil
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form className="carte formulaire" onSubmit={creer}>
        <h2>Nouvelle officine</h2>
        <p className="aide">Toutes les données de cet appareil seront envoyées en ligne.</p>
        <label className="champ">
          <span>Nom de l'officine</span>
          <input value={nom} onChange={(e) => setNom(e.target.value)} />
        </label>
        {creation.erreur && <p className="erreur" role="alert">{creation.erreur}</p>}
        <div className="actions">
          <button className="bouton" type="submit" disabled={creation.occupe}>Créer mon officine en ligne</button>
        </div>
      </form>
      <form className="carte formulaire" onSubmit={rejoindre}>
        <h2>Officine existante</h2>
        <label className="champ">
          <span>Code d'invitation</span>
          <input value={code} autoCapitalize="characters" onChange={(e) => setCode(e.target.value)} />
        </label>
        {adhesion.erreur && <p className="erreur" role="alert">{adhesion.erreur}</p>}
        <div className="actions">
          <button className="bouton" type="submit" disabled={adhesion.occupe || !code.trim()}>Rejoindre avec un code</button>
        </div>
      </form>
    </div>
  );
}

function MonOfficine() {
  const { session, officineId, role, erreur, synchroniserMaintenant } = useSync();
  const officine = session?.officines.find((o) => o.id === officineId);
  return (
    <div className="parametres">
      <RefusSync />
      <EnTeteSession />
      <section className="carte formulaire">
        <h2>Officine</h2>
        <p>{officine ? officine.nom : 'Officine inconnue pour ce compte'}{role && ` — ${LIBELLES_ROLES[role]}`}</p>
        <p className="actions"><EtatSync /></p>
        {erreur && <p className="erreur">{erreur}</p>}
        <div className="actions">
          <button className="bouton secondaire" type="button" onClick={() => { synchroniserMaintenant(); }}>
            Synchroniser maintenant
          </button>
        </div>
      </section>
      {role === 'proprietaire' && officineId && <Membres officineId={officineId} />}
      <Detacher />
    </div>
  );
}

/** Modifications refusées par le serveur : déjà remplacées sur l'appareil par la version de l'officine. */
function RefusSync() {
  const { refus, effacerRefus } = useSync();
  const { occupe, erreur, executer } = useAction();
  if (refus.length === 0) return null;
  return (
    <section className="carte formulaire">
      <h2>{texteRefus(refus.length)}</h2>
      <p className="aide">Le serveur les a refusées : cet appareil a repris la version de l'officine.</p>
      <ul className="liste-simple" aria-label="Modifications refusées">
        {refus.map((r, i) => (
          <li key={`${r.table}-${r.cle}-${i}`}>
            {LIBELLES_TABLES[r.table] ?? r.table}{r.libelle ? ` « ${r.libelle} »` : ''} : {LIBELLES_MOTIFS[r.motif] ?? r.motif}
          </li>
        ))}
      </ul>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      <div className="actions">
        <button className="bouton" type="button" disabled={occupe} onClick={() => executer(effacerRefus)}>J'ai compris</button>
      </div>
    </section>
  );
}

const CONFIRMER_DETACHER = 'Les données de l\'officine seront retirées de cet appareil. Elles restent en ligne. Continuer ?';

function Detacher() {
  const depot = useDepot();
  const { detacherOfficine } = useSync();
  const { occupe, erreur, executer } = useAction();
  const detacher = () => executer(async () => {
    if ((await depot.fileSync()).length > 0) {
      throw new ErreurSaisie('Des modifications ne sont pas encore envoyées. Reconnectez-vous et synchronisez d\'abord.');
    }
    if (!window.confirm(CONFIRMER_DETACHER)) return;
    await detacherOfficine();
  });
  return (
    <section className="carte formulaire">
      <h2>Cet appareil</h2>
      <p className="aide">Cet appareil est rattaché à une officine en ligne.</p>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      <div className="actions">
        <button className="bouton danger" type="button" disabled={occupe} onClick={detacher}>
          Détacher cet appareil de l'officine
        </button>
      </div>
    </section>
  );
}

function Membres({ officineId }: { officineId: string }) {
  const { client, session } = useSync();
  const [membres, setMembres] = useState<{ userId: string; role: Role }[] | null>(null);
  const [roleInvite, setRoleInvite] = useState<Role>('comptable');
  const [code, setCode] = useState<string | null>(null);
  const { occupe, erreur, setErreur, executer } = useAction();

  useEffect(() => {
    if (!client) return;
    let actif = true;
    listerMembres(client, officineId).then(
      (m) => { if (actif) setMembres(m); },
      (e) => { if (actif) setErreur(message(e)); },
    );
    return () => { actif = false; };
  }, [client, officineId, setErreur]);

  const inviter = () => {
    if (!client) return;
    setCode(null);
    executer(async () => setCode(await creerInvitation(client, officineId, roleInvite)));
  };

  return (
    <section className="carte formulaire">
      <h2>Membres</h2>
      {membres && (
        <ul className="liste-simple">
          {membres.map((m) => (
            <li key={m.userId}>
              <span>{LIBELLES_ROLES[m.role]}{m.userId === session?.utilisateur?.id ? ' (vous)' : ` · ${m.userId.slice(0, 8)}`}</span>
            </li>
          ))}
        </ul>
      )}
      <label className="champ">
        <span>Rôle de l'invité</span>
        <select value={roleInvite} onChange={(e) => setRoleInvite(e.target.value as Role)}>
          <option value="comptable">Comptable</option>
          <option value="saisie">Saisie</option>
        </select>
      </label>
      {erreur && <p className="erreur" role="alert">{erreur}</p>}
      <div className="actions">
        <button className="bouton" type="button" disabled={occupe} onClick={inviter}>Générer un code d'invitation</button>
      </div>
      {code && (
        <p className="mention">Code à transmettre : <strong>{code}</strong></p>
      )}
    </section>
  );
}
