// Helpers for the setup, deploy, verify and e2e scripts.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { getIntegrationStatus, type PaymeClient } from '@paymepos/node';
import { paymeClient } from '../supabase/functions/_shared/payme.ts';

export const RECIPE = 'point-of-sale-payments';

/** A PayMe client for a key: on PAYME_API_BASE_URL when set, otherwise on the host the key picks. */
export const paymeFor = (key: string): PaymeClient => paymeClient(key, process.env.PAYME_API_BASE_URL);

/** The staff user that signs in to the till. */
export const STAFF_EMAIL = process.env.STAFF_EMAIL || 'staff@example.com';

export function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is not set. Run npm run setup first, or set it in the environment.`);
    process.exit(1);
  }
  return value;
}

/** Sets keys in a dotenv file, keeping every other line as it is. An `undefined` value removes the key. */
export function upsertEnvFile(path: string, entries: Record<string, string | undefined>): void {
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : [];
  for (const [key, value] of Object.entries(entries)) {
    const index = lines.findIndex((line) => line.startsWith(`${key}=`));
    if (value === undefined) {
      if (index !== -1) lines.splice(index, 1);
      delete process.env[key];
      continue;
    }
    if (index === -1) lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, `${key}=${value}`);
    else lines[index] = `${key}=${value}`;
    process.env[key] = value;
  }
  writeFileSync(path, `${lines.join('\n').replace(/\n*$/, '')}\n`);
}

/** Runs the Supabase CLI from node_modules and returns its output. */
export function supabase(args: string[], options: { quiet?: boolean } = {}): string {
  return execFileSync('npx', ['--no-install', 'supabase', ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', options.quiet ? 'pipe' : 'inherit'],
  });
}

export interface LocalSupabase {
  url: string;
  publishableKey: string;
  serviceRoleKey: string;
}

/** The local Supabase stack from `supabase start`, or null when it is not running. */
export function localSupabase(): LocalSupabase | null {
  try {
    const status = JSON.parse(supabase(['status', '-o', 'json'], { quiet: true })) as Record<string, string>;
    if (!status.API_URL) return null;
    return {
      url: status.API_URL,
      publishableKey: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
      serviceRoleKey: status.SERVICE_ROLE_KEY,
    };
  } catch {
    return null;
  }
}

/**
 * Creates the staff user that signs in to the till, with app_metadata.role 'staff': the role the
 * database and the edge functions check. Gives an existing user the role when it lacks it.
 * Returns the new password once, or null when the user already existed.
 */
export async function ensureStaffUser(
  url: string,
  serviceRoleKey: string,
  email: string,
): Promise<string | null> {
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
  if (error) throw error;
  const existing = data.users.find((user) => user.email === email);
  if (existing) {
    if (existing.app_metadata?.role !== 'staff') {
      const updated = await admin.auth.admin.updateUserById(existing.id, {
        app_metadata: { ...existing.app_metadata, role: 'staff' },
      });
      if (updated.error) throw updated.error;
    }
    return null;
  }

  const password = randomBytes(12).toString('base64url');
  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'staff' },
  });
  if (created.error) throw created.error;
  return password;
}

/** The recipe of the Point of Sale guide in the integration status: done once all four outcomes were seen. */
export async function readRecipe(payme: PaymeClient): Promise<{ done: boolean; [field: string]: unknown } | undefined> {
  const status = await getIntegrationStatus(payme);
  return status.recipes.find((recipe) => recipe.slug === RECIPE);
}
