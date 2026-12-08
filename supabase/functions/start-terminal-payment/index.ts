// Starts the card payment of an order on the till's terminal.
// POST { "orderId": "<uuid>" } → { "payment": <payments row> }
// Guide: https://www.paymepos.com/docs/guides/point-of-sale-payments.md#start-a-payment
import {
  adminClient,
  applyPayment,
  loadOrder,
  loadPayment,
  paymeConfig,
  planAttempt,
  readOrderId,
  requireStaff,
  terminalUuid,
  updateOrder,
} from '../_shared/db.ts';
import { HttpError, tillHandler } from '../_shared/http.ts';
import {
  findTerminalPaymentsByReference,
  PaymeError,
  startTerminalPayment,
  type TerminalPayment,
} from '../_shared/payme.ts';

Deno.serve(tillHandler(async (request) => {
  const db = adminClient();
  await requireStaff(request, db);
  const order = await loadOrder(db, await readOrderId(request));
  if (order.status === 'paid') throw new HttpError(409, 'order_paid', 'This order is paid.');

  const current = order.terminal_payment_uuid ? await loadPayment(db, order.terminal_payment_uuid) : null;
  const plan = planAttempt(order, current);
  if (plan.kind === 'follow') return { payment: plan.payment };
  // Store the Idempotency-Key before the start: a retry after a crash or a timeout gets the same payment back.
  if (plan.storeKey) {
    await updateOrder(db, order.id, { attempt_key: plan.attemptKey, terminal_payment_uuid: null });
  }

  const config = paymeConfig();
  let payment: TerminalPayment;
  try {
    payment = await startTerminalPayment(config, {
      terminalUuid: terminalUuid(),
      amount: { amount: order.total_minor, currency: order.currency },
      reference: order.id,
      idempotencyKey: plan.attemptKey,
    });
  } catch (error) {
    if (!(error instanceof PaymeError)) throw error; // a timeout or network error: the key stays for a retry
    const open = error.reason === 'reference_already_open';
    const paid = error.reason === 'reference_already_paid';
    if (!open && !paid) {
      // PayMe decides every refusal before anything reaches the terminal, so nothing started:
      // drop the key, so a reload does not send this attempt again.
      if (error.status < 500) await updateOrder(db, order.id, { attempt_key: null });
      throw error;
    }
    // PayMe already holds a payment for this order: take that one over.
    const found = await findTerminalPaymentsByReference(config, order.id);
    const existing = found.findLast((p) => (paid ? p.status === 'paid' : !p.final));
    if (!existing) throw error;
    payment = existing;
  }

  const row = await applyPayment(db, payment);
  await updateOrder(db, order.id, { terminal_payment_uuid: payment.uuid });
  return { payment: row };
}));
