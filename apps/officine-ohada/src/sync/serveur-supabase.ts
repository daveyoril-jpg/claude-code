import { createClient } from '@supabase/supabase-js';
import { ErreurSaisie } from '../domain/ecritures';
import type { ConfigSupabase } from './config';
import { MAJ_DEFAUT, type NomTable } from './horloge';
import type { Changement, CleEnregistrement, Refus, ServeurDistant } from './serveur';
import { ErreurReseau } from './serveur-memoire';

export interface ErreurClient {
  message: string;
  status?: number;
}
export interface ReponseClient<T = unknown> {
  data: T | null;
  error: ErreurClient | null;
}

export interface Requete extends PromiseLike<ReponseClient<Record<string, unknown>[]>> {
  eq(colonne: string, valeur: unknown): Requete;
  in(colonne: string, valeurs: unknown[]): Requete;
  gt(colonne: string, valeur: unknown): Requete;
  order(colonne: string, options?: { ascending?: boolean }): Requete;
  limit(n: number): Requete;
}

/** Sous-ensemble minimal du client Supabase, pour injecter un faux en test. */
export interface ClientSupabase {
  rpc(nom: string, args: Record<string, unknown>): PromiseLike<ReponseClient>;
  from(table: string): { select(colonnes: string): Requete };
  auth: {
    signInWithPassword(identifiants: { email: string; password: string }): PromiseLike<ReponseClient>;
    signUp(identifiants: { email: string; password: string }): PromiseLike<ReponseClient>;
    signOut(): PromiseLike<{ error: ErreurClient | null }>;
    getUser(): PromiseLike<
      ReponseClient<{ user: { id: string; email?: string | null } | null }>
    >;
  };
}

export function creerClient(config: ConfigSupabase): ClientSupabase {
  return createClient(config.url, config.cleAnon, {
    auth: { persistSession: true },
  }) as unknown as ClientSupabase;
}

const MESSAGES_SERVEUR: [string, string][] = [
  ['periode_cloturee', 'Opération dans une période clôturée'],
  ['role_insuffisant', 'Votre rôle ne permet pas cette modification'],
  ['acces_refuse', 'Accès refusé à cette officine'],
  ['invitation_invalide', 'Code invalide ou expiré'],
  ['changement_invalide', 'Données invalides refusées par le serveur'],
];

function estReseau(erreur: unknown): boolean {
  if (erreur instanceof TypeError) return /fetch|network|load failed/i.test(erreur.message);
  const e = erreur as Partial<ErreurClient> | null;
  if (!e) return false;
  if (typeof e.status === 'number' && (e.status === 0 || e.status >= 500)) return true;
  return /failed to fetch|networkerror|load failed|network request failed/i.test(e.message ?? '');
}

/** Traduit une erreur (rejet ou champ `error`) en ErreurReseau / ErreurSaisie. */
export function traduireErreur(erreur: unknown, messagesAuth: [RegExp, string][] = []): Error {
  if (erreur instanceof ErreurReseau || erreur instanceof ErreurSaisie) return erreur;
  if (estReseau(erreur)) return new ErreurReseau();
  const message = (erreur as Partial<ErreurClient> | null)?.message ?? '';
  for (const [code, texte] of MESSAGES_SERVEUR) {
    if (message.includes(code)) return new ErreurSaisie(texte);
  }
  for (const [motif, texte] of messagesAuth) {
    if (motif.test(message)) return new ErreurSaisie(texte);
  }
  return erreur instanceof Error ? erreur : new Error(message || 'Erreur inconnue');
}

/** Exécute un appel client et lève l'erreur traduite, qu'elle soit rejetée ou retournée. */
export async function appeler<T extends { error: ErreurClient | null }>(
  fn: () => PromiseLike<T>,
  messagesAuth: [RegExp, string][] = [],
): Promise<T> {
  let reponse: T;
  try {
    reponse = await fn();
  } catch (e) {
    throw traduireErreur(e, messagesAuth);
  }
  if (reponse.error) throw traduireErreur(reponse.error, messagesAuth);
  return reponse;
}

const LOT_LECTURE = 100;

export class ServeurSupabase implements ServeurDistant {
  constructor(private readonly client: ClientSupabase) {}

  async envoyer(officineId: string, changements: Changement[]): Promise<Refus[]> {
    const { data } = await appeler(() =>
      this.client.rpc('envoyer_changements', { officine: officineId, changements }),
    );
    return Array.isArray(data) ? (data as Refus[]) : [];
  }

  async lire(officineId: string, cles: CleEnregistrement[]): Promise<Changement[]> {
    const stockes = new Map<string, Changement>();
    const distinctes = [...new Set(cles.map((c) => c.cle))];
    // Par paquets : la liste de clés passe dans l'URL de la requête.
    for (let i = 0; i < distinctes.length; i += LOT_LECTURE) {
      const { data } = await appeler(() =>
        this.client
          .from('enregistrements')
          .select('table_nom, cle, maj, donnees')
          .eq('officine_id', officineId)
          .in('cle', distinctes.slice(i, i + LOT_LECTURE)),
      );
      for (const l of data ?? []) {
        stockes.set(`${l.table_nom}\u0000${l.cle}`, {
          table: l.table_nom as NomTable, cle: l.cle as string, maj: l.maj as string, donnees: l.donnees ?? null,
        });
      }
    }
    return cles.map(({ table, cle }) => stockes.get(`${table}\u0000${cle}`) ?? { table, cle, maj: MAJ_DEFAUT, donnees: null });
  }

  async recevoir(
    officineId: string,
    curseur: number | null,
    limite: number,
  ): Promise<{ changements: Changement[]; curseur: number | null }> {
    const { data } = await appeler(() =>
      this.client
        .from('enregistrements')
        .select('table_nom, cle, maj, donnees, seq')
        .eq('officine_id', officineId)
        .gt('seq', curseur ?? 0)
        .order('seq', { ascending: true })
        .limit(limite),
    );
    const lignes = data ?? [];
    if (lignes.length === 0) return { changements: [], curseur };
    return {
      changements: lignes.map((l) => ({
        table: l.table_nom as NomTable,
        cle: l.cle as string,
        maj: l.maj as string,
        donnees: l.donnees ?? null,
      })),
      curseur: Number(lignes[lignes.length - 1].seq),
    };
  }
}
