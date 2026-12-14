// npm run setup
//
// 1. PayMe test keys: reuses the ones in .env, or creates a test client without an account.
// 2. The terminal: the virtual terminal of the test client.
// 3. supabase/functions/.env: what the edge functions need on your machine.
// 4. When `npx supabase start` runs: the Supabase URL and key for the till, and a staff user.
//
// Keys and passwords go to .env and supabase/functions/.env, which git ignores.
import { randomUUID } from 'node:crypto';
import { createTestSandbox, listTerminals } from '@paymepos/node';
import { ensureStaffUser, localSupabase, paymeFor, STAFF_EMAIL, upsertEnvFile } from './lib.ts';

if (process.env.PAYME_TEST_POS_KEY) {
  console.log('PayMe test keys found in .env.');
} else {
  // Store the Idempotency-Key before sending: a retry returns the same test client.
  if (!process.env.PAYME_TEST_IDEMPOTENCY_KEY) upsertEnvFile('.env', { PAYME_TEST_IDEMPOTENCY_KEY: randomUUID() });
  console.log('Creating a PayMe test client without an account (up to 60 seconds)...');
  // The sandbox route takes no key: `test_none` only picks the test platform host.
  const sandbox = await createTestSandbox(paymeFor('test_none'), {
    idempotencyKey: process.env.PAYME_TEST_IDEMPOTENCY_KEY ?? '',
    appDescription:
      'A cafe till built on Supabase that takes card payments on a PayMe terminal: the open-source PayMe sample payme-supabase-pos.',
    company: 'PayMe Supabase till',
    source: 'sample-payme-supabase-pos',
  });
  upsertEnvFile('.env', {
    PAYME_TEST_ECOM_KEY: sandbox.apiKeys.ecom,
    PAYME_TEST_POS_KEY: sandbox.apiKeys.pos,
    PAYME_TEST_STORE_UUID: sandbox.stores.ecom.uuid,
    PAYME_TEST_TERMINAL_UUID: sandbox.terminal.uuid,
  });
  console.log(`
Test client created. Keep it by claiming it before ${sandbox.claim.expiresAt}:
  ${sandbox.claim.url}
Treat this link like a password: whoever opens it first owns the test client. Unclaimed test
clients are deleted after 7 days. Running setup again does not show the link again.
`);
}

if (!process.env.PAYME_TEST_TERMINAL_UUID) {
  const terminals = await listTerminals(paymeFor(process.env.PAYME_TEST_POS_KEY ?? ''));
  if (terminals.length === 0) {
    console.error('No terminal can take a payment with this key. A test client comes with a virtual terminal.');
    process.exit(1);
  }
  upsertEnvFile('.env', { PAYME_TEST_TERMINAL_UUID: terminals[0].uuid });
  console.log(`Using terminal "${terminals[0].name}". Change PAYME_TEST_TERMINAL_UUID in .env to pick another one.`);
}

upsertEnvFile('supabase/functions/.env', {
  // Unset, the key picks the host: an override an earlier run wrote is removed.
  PAYME_API_BASE_URL: process.env.PAYME_API_BASE_URL || undefined,
  PAYME_POS_KEY: process.env.PAYME_TEST_POS_KEY ?? '',
  PAYME_TERMINAL_UUID: process.env.PAYME_TEST_TERMINAL_UUID ?? '',
  ...(process.env.PAYME_WEBHOOK_SECRET ? { PAYME_WEBHOOK_SECRET: process.env.PAYME_WEBHOOK_SECRET } : {}),
});
console.log('Wrote supabase/functions/.env for the edge functions.');

const local = localSupabase();
if (!local) {
  console.log('\nSupabase is not running. Start it with `npx supabase start`, then run `npm run setup` again.');
  process.exit(0);
}

upsertEnvFile('.env', { VITE_SUPABASE_URL: local.url, VITE_SUPABASE_PUBLISHABLE_KEY: local.publishableKey });
const password = await ensureStaffUser(local.url, local.serviceRoleKey, STAFF_EMAIL);
if (password) {
  upsertEnvFile('.env', { STAFF_EMAIL, STAFF_PASSWORD: password });
  console.log(`Created the staff user ${STAFF_EMAIL}. Its password is in .env as STAFF_PASSWORD.`);
} else {
  console.log(`The staff user ${STAFF_EMAIL} exists.`);
}

console.log(`
Ready. Next:
  npx supabase functions serve    # the edge functions, in a second terminal
  npm run dev                     # the till on http://localhost:5173
`);
