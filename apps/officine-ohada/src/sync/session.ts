import { ErreurSaisie } from '../domain/ecritures';
import { appeler, type ClientSupabase } from './serveur-supabase';

export type Role = 'proprietaire' | 'comptable' | 'saisie';

export interface Session {
  utilisateur: { id: string; email: string } | null;
  officines: { id: string; nom: string; role: Role }[];
}

const MESSAGES_AUTH: [RegExp, string][] = [
  [/invalid login credentials|invalid credentials/i, 'E-mail ou mot de passe incorrect'],
  [/already registered|already been registered|user_already_exists/i, 'Cet e-mail a déjà un compte'],
  [/password.*(at least|short|characters)/i, 'Le mot de passe doit faire au moins 8 caractères'],
];

export async function seConnecter(
  client: ClientSupabase,
  email: string,
  motDePasse: string,
): Promise<void> {
  await appeler(
    () => client.auth.signInWithPassword({ email, password: motDePasse }),
    MESSAGES_AUTH,
  );
}

export async function creerCompte(
  client: ClientSupabase,
  email: string,
  motDePasse: string,
): Promise<void> {
  if (motDePasse.length < 8) {
    throw new ErreurSaisie('Le mot de passe doit faire au moins 8 caractères');
  }
  await appeler(() => client.auth.signUp({ email, password: motDePasse }), MESSAGES_AUTH);
}

export async function seDeconnecter(client: ClientSupabase): Promise<void> {
  await appeler(() => client.auth.signOut());
}

export async function lireSession(client: ClientSupabase): Promise<Session> {
  const { data } = await appeler(() => client.auth.getUser());
  const user = data?.user;
  if (!user) return { utilisateur: null, officines: [] };
  const membres = (
    await appeler(() => client.from('membres').select('officine_id, role').eq('user_id', user.id))
  ).data ?? [];
  if (membres.length === 0) {
    return { utilisateur: { id: user.id, email: user.email ?? '' }, officines: [] };
  }
  const noms = (
    await appeler(() =>
      client
        .from('officines')
        .select('id, nom')
        .in('id', membres.map((m) => m.officine_id)),
    )
  ).data ?? [];
  const parId = new Map(noms.map((o) => [o.id as string, o.nom as string]));
  return {
    utilisateur: { id: user.id, email: user.email ?? '' },
    officines: membres.map((m) => ({
      id: m.officine_id as string,
      nom: parId.get(m.officine_id as string) ?? '',
      role: m.role as Role,
    })),
  };
}

export async function creerOfficine(client: ClientSupabase, nom: string): Promise<string> {
  const { data } = await appeler(() => client.rpc('creer_officine', { nom }));
  return data as string;
}

export async function creerInvitation(
  client: ClientSupabase,
  officineId: string,
  role: Role,
): Promise<string> {
  const { data } = await appeler(() =>
    client.rpc('creer_invitation', { officine: officineId, role }),
  );
  return data as string;
}

export async function rejoindreOfficine(client: ClientSupabase, code: string): Promise<string> {
  const { data } = await appeler(() => client.rpc('rejoindre_officine', { code }));
  return data as string;
}
