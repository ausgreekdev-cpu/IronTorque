import { createBrowserSupabaseClient } from "@irontorque/core";
import type { SupabaseClient } from "@supabase/supabase-js";

export const supabase: SupabaseClient | null = createBrowserSupabaseClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
);
