import { createClient, type SupabaseClient, type User } from 'npm:@supabase/supabase-js@2';

function requireEnv(name: string): string {
  const value = Deno.env.get(name)?.trim() ?? '';
  if (!value) {
    throw new Error(`Fehlende Server-Umgebungsvariable: ${name}`);
  }
  return value;
}

export function getSupabaseUrl(): string {
  return requireEnv('SUPABASE_URL').replace(/\/+$/, '');
}

/**
 * Erzeugt einen rein serverseitigen Admin-Client (service_role).
 * Wird ausschliesslich innerhalb von Edge Functions verwendet.
 */
export function createServiceRoleClient(): SupabaseClient {
  return createClient(getSupabaseUrl(), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Prueft das Supabase-JWT aus dem Authorization-Header direkt gegen Supabase Auth.
 * Gibt bei gueltigem Login den authentifizierten Benutzer zurueck, sonst null.
 */
export async function authenticateRequestUser(req: Request): Promise<User | null> {
  const authHeader = req.headers.get('authorization') ?? '';
  if (!authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }

  const jwt = authHeader.slice(7).trim();
  if (jwt.length < 20) {
    return null;
  }

  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')?.trim();
  const verificationKey = anonKey || requireEnv('SUPABASE_SERVICE_ROLE_KEY');

  const authClient = createClient(getSupabaseUrl(), verificationKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  const { data, error } = await authClient.auth.getUser(jwt);
  if (error || !data.user) {
    return null;
  }

  return data.user;
}
