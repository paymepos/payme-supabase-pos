import { assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { Webhook } from 'npm:standardwebhooks@1.4.2';
import { type PaymeEvent, verifyEvent } from './webhook.ts';

const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
const otherSecret = 'whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD';

const event: PaymeEvent = {
  id: '7e2a9c41-5b8d-5f03-a6e1-2c4b9d7f0a35',
  type: 'terminalPayment.updated',
  version: '1',
  environment: 'test',
  createdAt: '2026-12-08T10:00:06Z',
  data: { uuid: '3f1c9a52-7d0e-4b5a-8a53-1d7a3b9e0c11', status: 'paid', version: 3 },
};
const body = JSON.stringify(event);

const signedHeaders = (signingSecret: string, sentAt = new Date()): Headers =>
  new Headers({
    'webhook-id': event.id,
    'webhook-timestamp': String(Math.floor(sentAt.getTime() / 1000)),
    'webhook-signature': new Webhook(signingSecret).sign(event.id, sentAt, body),
  });

Deno.test('verifyEvent returns the event for a valid signature', () => {
  assertEquals(verifyEvent(body, signedHeaders(secret), secret), event);
});

Deno.test('verifyEvent rejects a signature made with another secret', () => {
  assertThrows(() => verifyEvent(body, signedHeaders(otherSecret), secret));
});

Deno.test('verifyEvent rejects a changed body', () => {
  assertThrows(() => verifyEvent(body.replace('paid', 'refused'), signedHeaders(secret), secret));
});

Deno.test('verifyEvent rejects a timestamp more than 5 minutes old', () => {
  const sixMinutesAgo = new Date(Date.now() - 6 * 60 * 1000);
  assertThrows(() => verifyEvent(body, signedHeaders(secret, sixMinutesAgo), secret));
});

Deno.test('verifyEvent accepts two signatures after a secret rotation', () => {
  const sentAt = new Date();
  const headers = signedHeaders(secret, sentAt);
  const old = new Webhook(otherSecret).sign(event.id, sentAt, body);
  headers.set('webhook-signature', `${old} ${headers.get('webhook-signature')}`);
  assertEquals(verifyEvent(body, headers, secret).id, event.id);
});

Deno.test('verifyEvent rejects a request without signature headers', () => {
  assertThrows(() => verifyEvent(body, new Headers(), secret));
});
