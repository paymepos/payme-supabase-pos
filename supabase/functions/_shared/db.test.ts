import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { dropsAttemptKey, planAttempt, requireStaff } from './db.ts';
import { HttpError } from './http.ts';
import { PaymeError } from './payme.ts';

const running = { final: false, can_retry: false };
const refused = { final: true, can_retry: true };
const inReview = { final: false, can_retry: false };

Deno.test('planAttempt: a first Charge stores a new key', () => {
  assertEquals(planAttempt({ attempt_key: null }, null, () => 'new'), { kind: 'start', attemptKey: 'new', storeKey: true });
});

Deno.test('planAttempt: a start that timed out is sent again with the stored key', () => {
  assertEquals(planAttempt({ attempt_key: 'stored' }, null, () => 'new'), {
    kind: 'start',
    attemptKey: 'stored',
    storeKey: false,
  });
});

Deno.test('planAttempt: a running payment or one in review is followed, never started twice', () => {
  assertEquals(planAttempt({ attempt_key: 'stored' }, running), { kind: 'follow', payment: running });
  assertEquals(planAttempt({ attempt_key: 'stored' }, inReview), { kind: 'follow', payment: inReview });
});

Deno.test('planAttempt: a retry after a refused payment gets a new key', () => {
  assertEquals(planAttempt({ attempt_key: 'stored' }, refused, () => 'new'), {
    kind: 'start',
    attemptKey: 'new',
    storeKey: true,
  });
});

const startError = (status: number, reason?: string) => new PaymeError(status, reason ? { reason } : {}, null);

Deno.test('dropsAttemptKey: a start without an answer from PayMe (a timeout) keeps the key', () => {
  assertEquals(dropsAttemptKey(startError(0)), false);
});

Deno.test('dropsAttemptKey: a PayMe refusal drops the key, since nothing reached the terminal', () => {
  for (const error of [startError(409, 'terminal_busy'), startError(422, 'validation_failed'), startError(401)]) {
    assertEquals(dropsAttemptKey(error), true, `status ${error.status}`);
  }
});

Deno.test('dropsAttemptKey: a PayMe fault keeps the key, since the start may have gone through', () => {
  for (const error of [startError(502), startError(503)]) {
    assertEquals(dropsAttemptKey(error), false, `status ${error.status}`);
  }
});

const request = (token?: string): Request =>
  new Request('http://localhost', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} });

const clientWith = (user: { id: string; app_metadata: Record<string, unknown> } | null) =>
  ({
    auth: { getUser: () => Promise.resolve({ data: { user }, error: user ? null : new Error('invalid token') }) },
  }) as unknown as Parameters<typeof requireStaff>[1];

Deno.test('requireStaff refuses a request without a token', async () => {
  const error = await assertRejects(() => requireStaff(request(), clientWith(null)), HttpError);
  assertEquals([error.status, error.reason], [401, 'sign_in_required']);
});

Deno.test('requireStaff refuses a signed-in user without the staff role', async () => {
  const stranger = { id: 'user-1', app_metadata: { provider: 'email' } };
  const error = await assertRejects(() => requireStaff(request('jwt'), clientWith(stranger)), HttpError);
  assertEquals([error.status, error.reason], [403, 'staff_only']);
});

Deno.test('requireStaff lets staff through', async () => {
  const staff = { id: 'user-2', app_metadata: { role: 'staff' } };
  assertEquals(await requireStaff(request('jwt'), clientWith(staff)), undefined);
});
