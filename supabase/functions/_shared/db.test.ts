import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { planAttempt, requireStaff } from './db.ts';
import { HttpError } from './http.ts';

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
