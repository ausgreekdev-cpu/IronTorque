import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Browser Supabase client factory.
 *
 * Server-side code (Netlify/Edge functions) must create its own client per
 * request with the secret/service key — never import a module-level client
 * holding a secret key into browser bundles.
 */
export function createBrowserSupabaseClient(
  url: string | undefined,
  publishableKey: string | undefined,
): SupabaseClient | null {
  if (!url || !publishableKey) return null;
  return createClient(url, publishableKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}
