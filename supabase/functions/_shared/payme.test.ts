import { assert, assertEquals, assertRejects } from 'jsr:@std/assert@1';
import {
  cancelTerminalPayment,
  createTestSandbox,
  environmentOfKey,
  getTerminalPayment,
  PaymeError,
  startTerminalPayment,
  type TerminalPayment,
} from './payme.ts';

const config = { baseUrl: 'https://api.example.test', key: 'test_key' };

const payment: TerminalPayment = {
  uuid: '3f1c9a52-7d0e-4b5a-8a53-1d7a3b9e0c11',
  status: 'in_progress',
  version: 1,
  final: false,
  canRetry: false,
  amount: { amount: 1000, currency: 'EUR' },
  reference: 'order-1',
  terminalUuid: '9a0e6f52-3b8e-4c1f-9a63-2f5e8d1b4c70',
  environment: 'test',
  paymentUuid: null,
  reason: null,
};

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
}

/** Replaces fetch with a queue of answers for the duration of one test. */
async function withFetch(answers: Response[], test: (calls: Call[]) => Promise<void>): Promise<void> {
  const calls: Call[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : null,
    });
    const answer = answers.shift();
    if (!answer) throw new Error('No answer queued');
    return Promise.resolve(answer);
  };
  try {
    await test(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const ok = (data: unknown, status = 200): Response => Response.json({ data }, { status });
const problem = (status: number, reason: string, headers: Record<string, string> = {}): Response =>
  Response.json({ status, reason, code: '20111', detail: `detail for ${reason}` }, { status, headers });

Deno.test('startTerminalPayment sends the key, the Idempotency-Key and the payment', async () => {
  await withFetch([ok(payment, 202)], async (calls) => {
    const result = await startTerminalPayment(config, {
      terminalUuid: payment.terminalUuid,
      amount: payment.amount,
      reference: 'order-1',
      idempotencyKey: 'key-1',
    });
    assertEquals(result, payment);
    assertEquals(calls[0].url, 'https://api.example.test/pos/v1/client/terminalPayments');
    assertEquals(calls[0].method, 'POST');
    assertEquals(calls[0].headers.get('Authorization'), 'Bearer test_key');
    assertEquals(calls[0].headers.get('Idempotency-Key'), 'key-1');
    assertEquals(JSON.parse(calls[0].body ?? ''), {
      terminalUuid: payment.terminalUuid,
      amount: payment.amount,
      reference: 'order-1',
    });
  });
});

Deno.test('startTerminalPayment repeats the same request after terminal_hold', async () => {
  await withFetch([problem(409, 'terminal_hold', { 'Retry-After': '1' }), ok(payment, 202)], async (calls) => {
    const result = await startTerminalPayment(config, {
      terminalUuid: payment.terminalUuid,
      amount: payment.amount,
      reference: 'order-1',
      idempotencyKey: 'key-1',
    });
    assertEquals(result.uuid, payment.uuid);
    assertEquals(calls.length, 2);
    assertEquals(calls[1].headers.get('Idempotency-Key'), 'key-1');
    assertEquals(calls[1].body, calls[0].body);
  });
});

Deno.test('startTerminalPayment gives up after three terminal_hold answers', async () => {
  const hold = (): Response => problem(409, 'terminal_hold', { 'Retry-After': '1' });
  await withFetch([hold(), hold(), hold()], async (calls) => {
    const error = await assertRejects(
      () =>
        startTerminalPayment(config, {
          terminalUuid: payment.terminalUuid,
          amount: payment.amount,
          reference: 'order-1',
          idempotencyKey: 'key-1',
        }),
      PaymeError,
    );
    assertEquals(error.reason, 'terminal_hold');
    assertEquals(calls.length, 3);
  });
});

Deno.test('a refusal becomes a PaymeError with status, reason and code', async () => {
  await withFetch([problem(409, 'reference_already_open')], async (calls) => {
    const error = await assertRejects(
      () =>
        startTerminalPayment(config, {
          terminalUuid: payment.terminalUuid,
          amount: payment.amount,
          reference: 'order-1',
          idempotencyKey: 'key-1',
        }),
      PaymeError,
    );
    assertEquals(error.status, 409);
    assertEquals(error.reason, 'reference_already_open');
    assertEquals(error.code, '20111');
    assertEquals(error.message, 'detail for reference_already_open');
    assertEquals(calls.length, 1);
  });
});

Deno.test('an error answer that is not JSON still becomes a PaymeError', async () => {
  await withFetch([new Response('Bad gateway', { status: 502 })], async () => {
    const error = await assertRejects(() => getTerminalPayment(config, payment.uuid), PaymeError);
    assertEquals(error.status, 502);
    assertEquals(error.reason, null);
    assertEquals(error.message, 'Bad gateway');
  });
});

Deno.test('getTerminalPayment holds the read with since and wait', async () => {
  await withFetch([ok({ ...payment, version: 2, status: 'paid', final: true })], async (calls) => {
    const result = await getTerminalPayment(config, payment.uuid, { since: 1, wait: 25 });
    assertEquals(result.status, 'paid');
    assertEquals(calls[0].url, `https://api.example.test/pos/v1/client/terminalPayments/${payment.uuid}?since=1&wait=25`);
  });
});

Deno.test('cancelTerminalPayment sends no body and no Content-Type', async () => {
  await withFetch([ok(payment, 202)], async (calls) => {
    await cancelTerminalPayment(config, payment.uuid);
    assertEquals(calls[0].method, 'POST');
    assertEquals(calls[0].url, `https://api.example.test/pos/v1/client/terminalPayments/${payment.uuid}/cancel`);
    assertEquals(calls[0].body, null);
    assertEquals(calls[0].headers.get('Content-Type'), null);
  });
});

Deno.test('createTestSandbox repeats with the same key while set-up resumes', async () => {
  const sandbox = { apiKeys: { pos: 'test_pos', ecom: 'test_ecom' } };
  await withFetch([problem(503, 'setup_incomplete', { 'Retry-After': '1' }), ok(sandbox, 201)], async (calls) => {
    const result = await createTestSandbox('https://api.example.test', {
      idempotencyKey: 'sandbox-key-0123456789-0123456789',
      appDescription: 'A till that takes card payments.',
      source: 'sample-payme-supabase-pos',
    });
    assertEquals(result.apiKeys.pos, 'test_pos');
    assertEquals(calls.length, 2);
    assertEquals(calls[0].headers.get('Authorization'), null);
    assertEquals(calls[1].headers.get('Idempotency-Key'), 'sandbox-key-0123456789-0123456789');
    assert(!JSON.parse(calls[0].body ?? '{}').idempotencyKey);
  });
});

Deno.test('environmentOfKey reads the key prefix', () => {
  assertEquals(environmentOfKey('live_abc'), 'live');
  assertEquals(environmentOfKey('test_abc'), 'test');
});
