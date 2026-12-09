import { useEffect, useRef } from 'react';
import { Icon, type IconName } from '@/components/icon';
import { StatusPill } from '@/components/status-pill';
import { useTerminalPayment } from '@/hooks/use-terminal-payment';
import { formatMoney } from '@/lib/money';
import { cardLabel, type Tone } from '@/lib/status';

interface PaymentPanelProps {
  orderId: string;
  /** True right after Charge: start the payment without another tap. */
  autoStart: boolean;
  onClose: () => void;
}

const OUTCOMES: Record<string, { title: string; text: string; tone: Tone }> = {
  paid: { title: 'Paid', text: 'The payment is approved.', tone: 'success' },
  refused: { title: 'Declined', text: 'The card issuer declined the payment. Ask for another card, or try again.', tone: 'error' },
  cancelled: { title: 'Cancelled', text: 'The payment was stopped before the shopper paid. The order is not paid.', tone: 'neutral' },
  not_charged: { title: 'Not charged', text: 'The payment did not reach the terminal. Nothing was charged.', tone: 'warning' },
  needs_review: {
    title: 'Checking',
    text: 'PayMe is checking this payment. Do not take a second payment for this order.',
    tone: 'warning',
  },
};

const TONE_ICON: Record<Tone, IconName> = {
  success: 'check-circle',
  error: 'x-circle',
  warning: 'warning',
  info: 'info',
  neutral: 'info',
};

/** The dialog the cashier sees while the shopper pays on the terminal. Modal: the till behind it is inert. */
export function PaymentPanel({ orderId, autoStart, onClose }: PaymentPanelProps): React.JSX.Element {
  const { order, payment, earlierPaid, phase, error, cancelling, charge, cancel } = useTerminalPayment(orderId, autoStart);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  const outcome = payment ? OUTCOMES[payment.status] : undefined;
  const amount = payment
    ? formatMoney(payment.amount_minor, payment.currency)
    : order
      ? formatMoney(order.total_minor, order.currency)
      : '';
  const paidTwice = earlierPaid !== null && payment?.status === 'paid';
  const card = payment ? cardLabel(payment) : null;

  let tone: Tone | null = null;
  let title: React.ReactNode = null;
  let detail: string | null = null;
  let body: string | null = null;
  if (phase === 'loading' || phase === 'starting') {
    title = (
      <>
        <span className="spinner" aria-hidden="true" />
        Sending to the terminal
      </>
    );
    body = 'PayMe sends the payment to the terminal. This can take a few seconds.';
  } else if (phase === 'error' && error) {
    tone = 'error';
    title = 'Something went wrong';
    detail = `Reason: ${error.reason}`;
    body = error.message;
  } else if (phase === 'ready') {
    title = order?.status === 'paid' ? 'This order is paid' : 'Ready to charge';
  } else if (payment && outcome) {
    tone = outcome.tone;
    title = outcome.title;
    detail = card;
    body = outcome.text;
  } else if (phase === 'waiting') {
    title = (
      <span className="pulse">
        <Icon name="contactless-payment" /> Waiting for the card
      </span>
    );
    detail = 'Present the card on the terminal';
  }

  return (
    <dialog
      ref={dialog}
      className="panel"
      aria-labelledby="payment-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="panel-head">
        <h2 id="payment-title">Card payment</h2>
        {payment?.environment === 'test' && <StatusPill label="Test payment" tone="info" />}
      </div>

      <div className={tone ? `status-surface tone-${tone}` : 'status-surface'} aria-live="polite">
        <p className="status-title">
          {tone && <Icon name={TONE_ICON[tone]} />}
          {title}
        </p>
        {amount && <p className="status-amount num">{amount}</p>}
        <p className="status-detail">{detail}</p>
      </div>

      {(body || payment?.late_approval || (payment?.reason && payment.status !== 'paid')) && (
        <div className="panel-body">
          {body && <p>{body}</p>}
          {payment?.late_approval && <p className="caption">Approved after a decline: the shopper was charged after all.</p>}
          {payment?.reason && payment.status !== 'paid' && <p className="caption">Reason: {payment.reason}</p>}
        </div>
      )}

      {earlierPaid && !paidTwice && (
        <p className="notice tone-warning" role="alert">
          <Icon name="warning" />
          <span>
            An earlier payment of this order was approved after all
            {cardLabel(earlierPaid) ? ` (${cardLabel(earlierPaid)})` : ''}.
            {phase === 'waiting' ? ' Cancel this payment, so the shopper does not pay twice.' : ' The order is paid.'}
          </span>
        </p>
      )}
      {(paidTwice || payment?.possible_double_charge) && (
        <p className="notice tone-warning" role="alert">
          <Icon name="warning" />
          <span>This order may be paid twice. Check it in the PayMe dashboard and refund one of the payments.</span>
        </p>
      )}

      <div className="actions">
        {phase === 'waiting' && !outcome && (
          <button
            type="button"
            className={earlierPaid ? 'btn btn-primary btn-block' : 'btn btn-secondary btn-block'}
            onClick={() => void cancel()}
            disabled={cancelling}
          >
            {cancelling ? 'Cancelling…' : 'Cancel payment'}
          </button>
        )}
        {((phase === 'ready' && order?.status === 'open') ||
          phase === 'error' ||
          (phase === 'final' && payment?.can_retry && !earlierPaid)) && (
          <button type="button" className="btn btn-primary btn-block" onClick={() => void charge()}>
            <Icon name={phase === 'ready' ? 'contactless-payment' : 'arrow-clockwise'} />
            {phase === 'ready' ? `Charge ${amount} on the terminal` : 'Try again'}
          </button>
        )}
        {phase !== 'starting' && phase !== 'loading' && (
          <button
            type="button"
            className={payment?.status === 'paid' ? 'btn btn-primary btn-block' : 'btn btn-text btn-block btn-sm'}
            onClick={onClose}
          >
            {payment?.status === 'paid' && <Icon name="plus" />}
            {payment?.status === 'paid' ? 'New order' : 'Close'}
          </button>
        )}
      </div>
    </dialog>
  );
}
