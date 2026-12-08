/**
 * Every PayMe API call of this sample, in one file.
 *
 * It runs in Deno (the edge functions) and in Node (the scripts): it uses fetch only and takes
 * its configuration as an argument. Each function names the guide it follows; the map of all
 * guides is https://www.paymepos.com/docs/llms.txt
 */

/** The PayMe test platform: test keys, the virtual terminal, no real money. */
export const TEST_PLATFORM = 'https://api.paymepos.dev';

export interface PaymeConfig {
  /** API host: `https://api.paymepos.dev` (test platform) or `https://api.paymepos.com` (live). */
  baseUrl: string;
  /** API key, sent as a Bearer token. The till uses a Point of sale key (`client.pos`). */
  key: string;
}

/** Money in minor units: `{ amount: 1250, currency: 'EUR' }` is 12.50 euro. */
export interface Money {
  amount: number;
  currency: string;
}

export type TerminalPaymentStatus =
  | 'pending'
  | 'in_progress'
  | 'paid'
  | 'refused'
  | 'cancelled'
  | 'not_charged'
  | 'needs_review';

export interface TerminalPayment {
  uuid: string;
  status: TerminalPaymentStatus;
  version: number;
  final: boolean;
  canRetry: boolean;
  amount: Money;
  reference: string;
  terminalUuid: string;
  environment: 'test' | 'live';
  paymentUuid: string | null;
  reason: string | null;
  lateApproval?: boolean;
  possibleDoubleCharge?: boolean;
  result?: {
    cardBrand: string | null;
    lastFour: string | null;
    authCode: string | null;
  } | null;
}

export interface Terminal {
  uuid: string;
  name: string;
  storeUuid: string;
  currency: string;
  busy: boolean;
  online: boolean | null;
}

export interface Webhook {
  uuid: string;
  label: string | null;
  targetUrl: string;
  eventTypes: string[];
  status: string;
}

export interface WebhookSecret {
  uuid: string;
  secret: string;
}

export interface TestSandbox {
  client: { uuid: string };
  stores: { pos: { uuid: string }; ecom: { uuid: string } };
  terminal: { uuid: string; terminalId: string };
  apiKeys: { ecom: string; pos: string };
  claim: { url: string; expiresAt: string };
}

export interface IntegrationStatus {
  recipes: Array<{ slug: string; done: boolean; [field: string]: unknown }>;
}

/** A PayMe error answer (problem+json). Branch on `reason`, not on `code`. */
export class PaymeError extends Error {
  readonly status: number;
  readonly reason: string | null;
  readonly code: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(status: number, problem: Record<string, unknown>, retryAfterSeconds: number | null) {
    const detail = typeof problem.detail === 'string' ? problem.detail : `PayMe answered ${status}`;
    super(detail);
    this.name = 'PaymeError';
    this.status = status;
    this.reason = typeof problem.reason === 'string' ? problem.reason : null;
    this.code = typeof problem.code === 'string' ? problem.code : null;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** `test` for a `test_` key, `live` for a `live_` key. */
export const environmentOfKey = (key: string): 'test' | 'live' =>
  key.startsWith('live_') ? 'live' : 'test';

interface RequestOptions {
  method?: 'GET' | 'POST';
  key?: string;
  body?: unknown;
  idempotencyKey?: string;
  timeoutMs?: number;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const parseJson = (text: string): Record<string, unknown> => {
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { detail: text.slice(0, 200) };
  }
};

async function request<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', key, body, idempotencyKey, timeoutMs = 15_000 } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  // A request without a body sends no Content-Type: an empty JSON body answers 400.
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = parseJson(await response.text());
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('Retry-After'));
    throw new PaymeError(response.status, json, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null);
  }
  return json.data as T;
}

/**
 * Starts a card payment on a terminal. Answers the payment in `in_progress`, or already final
 * (`not_charged`) when it never reached the terminal: read `status` and `final`, a 2xx alone is
 * not a success. Send the same `idempotencyKey` again after a timeout or a crash to get the same
 * payment back. Waits and repeats once or twice while the terminal finishes the previous payment.
 * Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#start-a-payment
 */
export async function startTerminalPayment(
  config: PaymeConfig,
  input: { terminalUuid: string; amount: Money; reference: string; idempotencyKey: string },
): Promise<TerminalPayment> {
  const { idempotencyKey, ...payment } = input;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request<TerminalPayment>(`${config.baseUrl}/pos/v1/client/terminalPayments`, {
        method: 'POST',
        key: config.key,
        body: payment,
        idempotencyKey,
        // PayMe sends the payment to the terminal before it answers: up to about 10 seconds.
        timeoutMs: 30_000,
      });
    } catch (error) {
      // terminal_hold: the terminal is finishing the previous payment.
      if (!(error instanceof PaymeError) || error.reason !== 'terminal_hold' || attempt === 3) throw error;
      await sleep(Math.min(error.retryAfterSeconds ?? 2, 10) * 1000);
    }
  }
}

/**
 * Reads a terminal payment. With `since` (the version you hold) and `wait` (at most 25 seconds)
 * PayMe holds the answer until the payment changes; a final payment answers at once.
 * Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#follow-the-payment
 */
export function getTerminalPayment(
  config: PaymeConfig,
  uuid: string,
  hold?: { since: number; wait: number },
): Promise<TerminalPayment> {
  const query = hold ? `?since=${hold.since}&wait=${hold.wait}` : '';
  return request<TerminalPayment>(`${config.baseUrl}/pos/v1/client/terminalPayments/${uuid}${query}`, {
    key: config.key,
    // A held read stays open at most `wait` plus 2 seconds.
    timeoutMs: ((hold?.wait ?? 0) + 10) * 1000,
  });
}

/** Lists the terminal payments of one reference, oldest change first. */
export function findTerminalPaymentsByReference(config: PaymeConfig, reference: string): Promise<TerminalPayment[]> {
  const query = new URLSearchParams({ reference, limit: '100' });
  return request<TerminalPayment[]>(`${config.baseUrl}/pos/v1/client/terminalPayments?${query}`, { key: config.key });
}

/**
 * Asks the terminal to stop a payment. The shopper may still approve in time, so keep following
 * the payment until it is final.
 * Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#cancel-a-payment
 */
export function cancelTerminalPayment(config: PaymeConfig, uuid: string): Promise<TerminalPayment> {
  return request<TerminalPayment>(`${config.baseUrl}/pos/v1/client/terminalPayments/${uuid}/cancel`, {
    method: 'POST',
    key: config.key,
  });
}

/**
 * Lists the terminals that can take a payment.
 * Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#find-a-terminal
 */
export function listTerminals(config: PaymeConfig): Promise<Terminal[]> {
  return request<Terminal[]>(`${config.baseUrl}/pos/v1/client/terminalAvailability`, { key: config.key });
}

/** Guide: https://www.paymepos.com/docs/guides/webhooks.md#set-up-an-endpoint */
export function listWebhooks(config: PaymeConfig): Promise<Webhook[]> {
  return request<Webhook[]>(`${config.baseUrl}/webhooks/v1/client/webhooks?limit=100`, { key: config.key });
}

/** Creates a subscription. The answer holds the `whsec_` secret once and never again. */
export function createWebhook(
  config: PaymeConfig,
  input: { targetUrl: string; eventTypes: string[]; label?: string; channels?: string[] },
): Promise<WebhookSecret> {
  return request<WebhookSecret>(`${config.baseUrl}/webhooks/v1/client/webhooks`, {
    method: 'POST',
    key: config.key,
    body: input,
  });
}

/** Gives a subscription a new secret, for when the old one was lost. */
export function rotateWebhookSecret(config: PaymeConfig, uuid: string): Promise<WebhookSecret> {
  return request<WebhookSecret>(`${config.baseUrl}/webhooks/v1/client/webhooks/${uuid}/rotateSecret`, {
    method: 'POST',
    key: config.key,
  });
}

/**
 * Creates a test client with test keys and a virtual terminal, without an account. Test platform
 * only. A repeat with the same idempotency key returns the same client with new keys.
 * Guide: https://www.paymepos.com/docs/guides/quickstart.md#get-test-keys-without-an-account
 */
export async function createTestSandbox(
  baseUrl: string,
  input: { idempotencyKey: string; appDescription: string; company?: string; source?: string },
): Promise<TestSandbox> {
  const { idempotencyKey, ...body } = input;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request<TestSandbox>(`${baseUrl}/authentication/v1/auth/testSandboxes`, {
        method: 'POST',
        body,
        idempotencyKey,
        timeoutMs: 70_000,
      });
    } catch (error) {
      // 409: the first request is still running. 503: set-up stopped and resumes on a repeat.
      if (!(error instanceof PaymeError) || attempt === 5) throw error;
      if (error.status !== 503 && !(error.status === 409 && error.retryAfterSeconds !== null)) throw error;
      await sleep(Math.min(error.retryAfterSeconds ?? 5, 30) * 1000);
    }
  }
}

/** Progress per guide. Test platform only. */
export function getIntegrationStatus(config: PaymeConfig): Promise<IntegrationStatus> {
  return request<IntegrationStatus>(`${config.baseUrl}/developers/v1/client/integrationStatus`, { key: config.key });
}
