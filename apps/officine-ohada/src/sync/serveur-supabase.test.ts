import { describe, expect, it, vi } from 'vitest';
import { ErreurSaisie } from '../domain/ecritures';
import { configSupabase } from './config';
import { ErreurReseau } from './serveur-memoire';
import { MAJ_DEFAUT } from './horloge';
import { ServeurSupabase, type ClientSupabase } from './serveur-supabase';
import {
  creerCompte,
  creerInvitation,
  creerOfficine,
  lireSession,
  listerMembres,
  rejoindreOfficine,
  seConnecter,
  seDeconnecter,
} from './session';

type Reponse = { data: any; error: { message: string; status?: number } | null };

function clientFactice(opts: {
  rpc?: Reponse | (() => Promise<Reponse>);
  tables?: Record<string, Reponse>;
  auth?: Partial<Record<'signInWithPassword' | 'signUp' | 'signOut' | 'getUser', Reponse>>;
} = {}) {
  const appels: { rpc: unknown[][]; requetes: { table: string; ops: unknown[][] }[] } = {
    rpc: [],
    requetes: [],
  };
  const client: ClientSupabase = {
    rpc: async (nom, args) => {
      appels.rpc.push([nom, args]);
      const r = opts.rpc ?? { data: null, error: null };
      return typeof r === 'function' ? r() : r;
    },
    from: (table) => ({
      select: (colonnes) => {
        const req = { table, ops: [['select', colonnes]] as unknown[][] };
        appels.requetes.push(req);
        const q: any = {
          eq: (...a: unknown[]) => (req.ops.push(['eq', ...a]), q),
          in: (...a: unknown[]) => (req.ops.push(['in', ...a]), q),
          gt: (...a: unknown[]) => (req.ops.push(['gt', ...a]), q),
          order: (...a: unknown[]) => (req.ops.push(['order', ...a]), q),
          limit: (...a: unknown[]) => (req.ops.push(['limit', ...a]), q),
          then: (ok: any, ko: any) =>
            Promise.resolve(opts.tables?.[table] ?? { data: [], error: null }).then(ok, ko),
        };
        return q;
      },
    }),
    auth: {
      signInWithPassword: async () =>
        opts.auth?.signInWithPassword ?? { data: { user: null }, error: null },
      signUp: async () => opts.auth?.signUp ?? { data: { user: null }, error: null },
      signOut: async () => opts.auth?.signOut ?? { error: null },
      getUser: async () =>
        opts.auth?.getUser ?? { data: { user: null }, error: null },
    },
  };
  return { client, appels };
}

describe('configSupabase', () => {
  it('renvoie null sans variables', () => {
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    expect(configSupabase()).toBeNull();
    vi.unstubAllEnvs();
  });
  it('renvoie la config quand les deux variables existent', () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
    expect(configSupabase()).toEqual({ url: 'https://x.supabase.co', cleAnon: 'anon' });
    vi.unstubAllEnvs();
  });
});

describe('ServeurSupabase', () => {
  const ch = { table: 'operations' as const, cle: 'a', maj: '1', donnees: { x: 1 } };

  it('envoyer appelle la rpc avec les bons arguments', async () => {
    const { client, appels } = clientFactice();
    await new ServeurSupabase(client).envoyer('o1', [ch]);
    expect(appels.rpc).toEqual([['envoyer_changements', { officine: 'o1', changements: [ch] }]]);
  });

  it('envoyer renvoie les refus du serveur', async () => {
    const refus = [{ table: 'operations', cle: 'a', motif: 'periode_cloturee' }];
    const { client } = clientFactice({ rpc: { data: refus, error: null } });
    expect(await new ServeurSupabase(client).envoyer('o1', [ch])).toEqual(refus);
    const vide = clientFactice({ rpc: { data: null, error: null } });
    expect(await new ServeurSupabase(vide.client).envoyer('o1', [ch])).toEqual([]);
  });

  it('lire renvoie la version stockée de chaque clé demandée, absente = suppression par défaut', async () => {
    const { client, appels } = clientFactice({
      tables: {
        enregistrements: {
          data: [
            { table_nom: 'operations', cle: 'a', maj: '5', donnees: { x: 1 } },
            { table_nom: 'ecritures', cle: 'a', maj: '6', donnees: { y: 2 } }, // même clé, autre table
          ],
          error: null,
        },
      },
    });
    const r = await new ServeurSupabase(client).lire('o1', [{ table: 'operations', cle: 'a' }, { table: 'operations', cle: 'b' }]);
    expect(r).toEqual([
      { table: 'operations', cle: 'a', maj: '5', donnees: { x: 1 } },
      { table: 'operations', cle: 'b', maj: MAJ_DEFAUT, donnees: null },
    ]);
    const ops = appels.requetes[0].ops;
    expect(ops).toContainEqual(['eq', 'officine_id', 'o1']);
    expect(ops).toContainEqual(['in', 'cle', ['a', 'b']]);
  });

  it('recevoir mappe les lignes et renvoie le dernier seq', async () => {
    const { client, appels } = clientFactice({
      tables: {
        enregistrements: {
          data: [
            { table_nom: 'operations', cle: 'a', maj: '1', donnees: { x: 1 }, seq: 4 },
            { table_nom: 'meta', cle: 'b', maj: '2', donnees: null, seq: 7 },
          ],
          error: null,
        },
      },
    });
    const r = await new ServeurSupabase(client).recevoir('o1', 3, 50);
    expect(r.changements).toEqual([
      { table: 'operations', cle: 'a', maj: '1', donnees: { x: 1 } },
      { table: 'meta', cle: 'b', maj: '2', donnees: null },
    ]);
    expect(r.curseur).toBe(7);
    const ops = appels.requetes[0].ops;
    expect(ops).toContainEqual(['eq', 'officine_id', 'o1']);
    expect(ops).toContainEqual(['gt', 'seq', 3]);
    expect(ops).toContainEqual(['limit', 50]);
  });

  it('recevoir sans curseur utilise gt seq 0 et garde le curseur sans lignes', async () => {
    const { client, appels } = clientFactice();
    const r = await new ServeurSupabase(client).recevoir('o1', null, 10);
    expect(appels.requetes[0].ops).toContainEqual(['gt', 'seq', 0]);
    expect(r).toEqual({ changements: [], curseur: null });
    const r2 = await new ServeurSupabase(client).recevoir('o1', 9, 10);
    expect(r2.curseur).toBe(9);
  });

  it('un rejet Failed to fetch devient ErreurReseau', async () => {
    const { client } = clientFactice({
      rpc: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    await expect(new ServeurSupabase(client).envoyer('o1', [ch])).rejects.toBeInstanceOf(
      ErreurReseau,
    );
  });

  it('un TypeError sans rapport avec le réseau n est pas ErreurReseau', async () => {
    const { client } = clientFactice({
      rpc: () => Promise.reject(new TypeError('x is undefined')),
    });
    const p = new ServeurSupabase(client).envoyer('o1', [ch]);
    await expect(p).rejects.toBeInstanceOf(TypeError);
    await expect(p).rejects.not.toBeInstanceOf(ErreurReseau);
  });

  it('statut 0 ou 5xx devient ErreurReseau', async () => {
    for (const status of [0, 500, 503]) {
      const { client } = clientFactice({ rpc: { data: null, error: { message: 'boom', status } } });
      await expect(new ServeurSupabase(client).envoyer('o1', [ch])).rejects.toBeInstanceOf(
        ErreurReseau,
      );
    }
  });

  it('une erreur de lecture réseau devient ErreurReseau', async () => {
    const { client } = clientFactice({
      tables: { enregistrements: { data: null, error: { message: 'TypeError: Failed to fetch' } } },
    });
    await expect(new ServeurSupabase(client).recevoir('o1', null, 5)).rejects.toBeInstanceOf(
      ErreurReseau,
    );
  });

  it.each([
    ['periode_cloturee: x', 'Opération dans une période clôturée'],
    ['role_insuffisant', 'Votre rôle ne permet pas cette modification'],
    ['acces_refuse', 'Accès refusé à cette officine'],
    ['invitation_invalide', 'Code invalide ou expiré'],
    ['changement_invalide: table', 'Données invalides refusées par le serveur'],
  ])('traduit %s', async (message, attendu) => {
    const { client } = clientFactice({ rpc: { data: null, error: { message, status: 400 } } });
    const p = new ServeurSupabase(client).envoyer('o1', [ch]);
    await expect(p).rejects.toBeInstanceOf(ErreurSaisie);
    await expect(p).rejects.toThrow(attendu);
  });
});

describe('session', () => {
  it('seConnecter traduit les identifiants invalides', async () => {
    const { client } = clientFactice({
      auth: { signInWithPassword: { data: {}, error: { message: 'Invalid login credentials', status: 400 } } },
    });
    await expect(seConnecter(client, 'a@b.cd', 'motdepasse')).rejects.toThrow(
      'E-mail ou mot de passe incorrect',
    );
  });

  it('creerCompte refuse un mot de passe court sans appel réseau', async () => {
    const { client } = clientFactice();
    const spy = vi.spyOn(client.auth, 'signUp');
    await expect(creerCompte(client, 'a@b.cd', '1234567')).rejects.toThrow(
      'Le mot de passe doit faire au moins 8 caractères',
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('creerCompte traduit e-mail déjà utilisé', async () => {
    const { client } = clientFactice({
      auth: { signUp: { data: {}, error: { message: 'User already registered', status: 422 } } },
    });
    await expect(creerCompte(client, 'a@b.cd', 'motdepasse')).rejects.toThrow(
      'Cet e-mail a déjà un compte',
    );
  });

  it('seConnecter échoue en ErreurReseau hors ligne', async () => {
    const { client } = clientFactice();
    client.auth.signInWithPassword = () => Promise.reject(new TypeError('Failed to fetch'));
    await expect(seConnecter(client, 'a@b.cd', 'motdepasse')).rejects.toBeInstanceOf(ErreurReseau);
  });

  it('seDeconnecter appelle signOut', async () => {
    const { client } = clientFactice();
    const spy = vi.spyOn(client.auth, 'signOut');
    await seDeconnecter(client);
    expect(spy).toHaveBeenCalled();
  });

  it('lireSession déconnecté (AuthSessionMissingError renvoyée)', async () => {
    const { client } = clientFactice({
      auth: {
        getUser: {
          data: { user: null },
          error: { name: 'AuthSessionMissingError', message: 'Auth session missing!', status: 400 } as any,
        },
      },
    });
    expect(await lireSession(client)).toEqual({ utilisateur: null, officines: [] });
  });

  it('creerCompte détecte un e-mail existant (identities vide)', async () => {
    const { client } = clientFactice({
      auth: { signUp: { data: { user: { id: 'u', identities: [] } }, error: null } },
    });
    await expect(creerCompte(client, 'a@b.cd', 'motdepasse')).rejects.toThrow(
      'Cet e-mail a déjà un compte',
    );
  });

  it('lireSession sans utilisateur', async () => {
    const { client } = clientFactice();
    expect(await lireSession(client)).toEqual({ utilisateur: null, officines: [] });
  });

  it('lireSession joint membres et officines', async () => {
    const { client, appels } = clientFactice({
      auth: { getUser: { data: { user: { id: 'u1', email: 'a@b.cd' } }, error: null } },
      tables: {
        membres: {
          data: [
            { officine_id: 'o1', role: 'proprietaire' },
            { officine_id: 'o2', role: 'saisie' },
          ],
          error: null,
        },
        officines: {
          data: [
            { id: 'o1', nom: 'Alpha' },
            { id: 'o2', nom: 'Beta' },
          ],
          error: null,
        },
      },
    });
    const s = await lireSession(client);
    expect(s).toEqual({
      utilisateur: { id: 'u1', email: 'a@b.cd' },
      officines: [
        { id: 'o1', nom: 'Alpha', role: 'proprietaire' },
        { id: 'o2', nom: 'Beta', role: 'saisie' },
      ],
    });
    expect(appels.requetes[0].ops).toContainEqual(['eq', 'user_id', 'u1']);
  });

  it('lireSession sans officine ne lit pas la table officines', async () => {
    const { client, appels } = clientFactice({
      auth: { getUser: { data: { user: { id: 'u1', email: 'a@b.cd' } }, error: null } },
    });
    expect((await lireSession(client)).officines).toEqual([]);
    expect(appels.requetes.map((r) => r.table)).toEqual(['membres']);
  });

  it('creerOfficine, creerInvitation, rejoindreOfficine appellent les rpc', async () => {
    const a = clientFactice({ rpc: { data: 'o9', error: null } });
    expect(await creerOfficine(a.client, 'Ma pharmacie')).toBe('o9');
    expect(a.appels.rpc[0]).toEqual(['creer_officine', { nom: 'Ma pharmacie' }]);
    const b = clientFactice({ rpc: { data: 'CODE123', error: null } });
    expect(await creerInvitation(b.client, 'o1', 'saisie')).toBe('CODE123');
    expect(b.appels.rpc[0]).toEqual(['creer_invitation', { officine: 'o1', role: 'saisie' }]);
    const c = clientFactice({ rpc: { data: 'o1', error: null } });
    expect(await rejoindreOfficine(c.client, 'CODE123')).toBe('o1');
    expect(c.appels.rpc[0]).toEqual(['rejoindre_officine', { code: 'CODE123' }]);
  });

  it('rejoindreOfficine traduit invitation_invalide', async () => {
    const { client } = clientFactice({
      rpc: { data: null, error: { message: 'invitation_invalide', status: 400 } },
    });
    await expect(rejoindreOfficine(client, 'x')).rejects.toThrow('Code invalide ou expiré');
  });

  it('listerMembres lit les membres de l\'officine', async () => {
    const { client, appels } = clientFactice({
      tables: { membres: { data: [{ user_id: 'u1', role: 'proprietaire' }, { user_id: 'u2', role: 'saisie' }], error: null } },
    });
    expect(await listerMembres(client, 'off-1')).toEqual([
      { userId: 'u1', role: 'proprietaire' },
      { userId: 'u2', role: 'saisie' },
    ]);
    expect(appels.requetes[0]).toEqual({ table: 'membres', ops: [['select', 'user_id, role'], ['eq', 'officine_id', 'off-1']] });
  });
});
