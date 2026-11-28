export interface ConfigSupabase {
  url: string;
  cleAnon: string;
}

/** Lit la configuration publique (clé « anon » uniquement) ; null si absente. */
export function configSupabase(): ConfigSupabase | null {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const cleAnon = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !cleAnon) return null;
  return { url, cleAnon };
}
