// npm run deploy           puts the till on a hosted Supabase project, from your machine
// npm run deploy -- --ci   the CI run: the same, without the webhook subscription or the staff user
//
// Needs SUPABASE_PROJECT_REF, SUPABASE_DB_PASSWORD and a Supabase login (`npx supabase login`,
// or SUPABASE_ACCESS_TOKEN). Uses PAYME_TEST_POS_KEY and PAYME_TEST_TERMINAL_UUID from npm run setup.
// For real payments set PAYME_POS_KEY to a live_ key and PAYME_TERMINAL_UUID to the terminal at your
// counter. The live_ key picks the live platform, so leave PAYME_API_BASE_URL unset.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWebhook, listWebhooks, rotateWebhookSecret } from '@paymepos/node';
import { ensureStaffUser, paymeFor, required, STAFF_EMAIL, supabase, upsertEnvFile } from './lib.ts';

const ci = process.argv.includes('--ci');
const ref = required('SUPABASE_PROJECT_REF');
const remote = `--remote=${ref}`;
const projectUrl = `https://${ref}.supabase.co`;
const posKey = process.env.PAYME_POS_KEY || required('PAYME_TEST_POS_KEY');
const payme = paymeFor(posKey);

console.log(`Applying the migrations and the seed to ${ref}...`);
supabase(['db', 'push', remote, '--include-seed', '--password', required('SUPABASE_DB_PASSWORD'), '--yes']);

console.log('Deploying the edge functions...');
supabase(['functions', 'deploy', remote, '--use-api', '--yes']);

const secrets: Record<string, string> = {
  ...(process.env.PAYME_API_BASE_URL ? { PAYME_API_BASE_URL: process.env.PAYME_API_BASE_URL } : {}),
  PAYME_POS_KEY: posKey,
  PAYME_TERMINAL_UUID: process.env.PAYME_TERMINAL_UUID || required('PAYME_TEST_TERMINAL_UUID'),
};

if (!ci) {
  // Subscribe the payme-webhook function to terminal payment changes, once. PayMe shows the
  // secret only at create or rotate, so a subscription without a known secret gets a new one.
  const targetUrl = `${projectUrl}/functions/v1/payme-webhook`;
  const existing = (await listWebhooks(payme)).find((webhook) => webhook.targetUrl === targetUrl);
  let secret = existing ? process.env.PAYME_WEBHOOK_SECRET : undefined;
  if (!existing) {
    ({ secret } = await createWebhook(payme, {
      targetUrl,
      eventTypes: ['terminalPayment.updated'],
      label: 'payme-supabase-pos',
    }));
    console.log(`Subscribed ${targetUrl} to terminalPayment.updated.`);
  } else if (!secret) {
    ({ secret } = await rotateWebhookSecret(payme, String(existing.uuid)));
    console.log('Gave the existing webhook subscription a new secret.');
  }
  upsertEnvFile('.env', { PAYME_WEBHOOK_SECRET: secret ?? '' });
  secrets.PAYME_WEBHOOK_SECRET = secret ?? '';
}

// Through a file, so the key never shows up in the process list.
const dir = mkdtempSync(join(tmpdir(), 'payme-secrets-'));
try {
  const file = join(dir, 'secrets.env');
  writeFileSync(file, `${Object.entries(secrets).map(([name, value]) => `${name}=${value}`).join('\n')}\n`, { mode: 0o600 });
  supabase(['secrets', 'set', '--env-file', file, remote, '--yes']);
  console.log(`Set ${Object.keys(secrets).join(', ')} on the edge functions.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Unset, the key picks the host: an override an earlier deploy set is removed.
if (!secrets.PAYME_API_BASE_URL) {
  const current = JSON.parse(supabase(['secrets', 'list', remote, '-o', 'json'], { quiet: true })) as Array<{ name: string }>;
  if (current.some((secret) => secret.name === 'PAYME_API_BASE_URL')) {
    supabase(['secrets', 'unset', 'PAYME_API_BASE_URL', remote, '--yes']);
    console.log('Removed PAYME_API_BASE_URL from the edge functions: the key picks the PayMe host.');
  }
}

if (!ci) {
  const keys = JSON.parse(supabase(['projects', 'api-keys', remote, '--reveal', '-o', 'json'], { quiet: true })) as Array<
    Record<string, string>
  >;
  const find = (...names: string[]): string | undefined =>
    keys.find((entry) => names.includes(entry.name) || names.includes(entry.type))?.api_key;
  const serviceRoleKey = find('service_role', 'secret');
  const publishableKey = find('publishable', 'anon');

  if (serviceRoleKey) {
    const password = await ensureStaffUser(projectUrl, serviceRoleKey, STAFF_EMAIL);
    console.log(
      password
        ? `Created the staff user ${STAFF_EMAIL} with the password ${password}. Store it now: it is not shown again.`
        : `The staff user ${STAFF_EMAIL} exists.`,
    );
  }
  console.log(`
The till's backend runs on ${projectUrl}. Build the till for it with:
  VITE_SUPABASE_URL=${projectUrl} VITE_SUPABASE_PUBLISHABLE_KEY=${publishableKey ?? '<publishable key>'} npm run build
and host dist/ on any static host. Add its URL to the Auth site URL in the Supabase dashboard.
`);
}
