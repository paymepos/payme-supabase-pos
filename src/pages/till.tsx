import { useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icon';
import { Logo } from '@/components/logo';
import { OrdersList } from '@/components/orders-list';
import { PaymentPanel } from '@/components/payment-panel';
import { useOrders } from '@/hooks/use-orders';
import { formatMoney } from '@/lib/money';
import { DOCS_URL, TEST_AMOUNTS_URL } from '@/lib/status';
import { createOrder, db, isTillError, type Product } from '@/lib/supabase';

interface TillProps {
  email: string;
}

type Cart = Record<string, number>;

/** Finds the order whose payment was running when the till closed, so it can pick it up again. */
async function findPaymentInFlight(): Promise<string | null> {
  const { data, error } = await db()
    .from('orders')
    .select('id, terminal_payment_uuid, payments(uuid, final)')
    .eq('status', 'open')
    .not('attempt_key', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Could not check for a payment that was running: ${error.message}`);
  if (!data) return null;
  const current = data.payments.find((p) => p.uuid === data.terminal_payment_uuid);
  return !current || !current.final ? data.id : null;
}

export function Till({ email }: TillProps): React.JSX.Element {
  const [products, setProducts] = useState<Product[]>([]);
  const [cart, setCart] = useState<Cart>({});
  const [active, setActive] = useState<{ orderId: string; autoStart: boolean } | null>(null);
  const [charging, setCharging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { orders } = useOrders();

  useEffect(() => {
    let mounted = true;
    const load = async (): Promise<void> => {
      const { data, error: loadError } = await db().from('products').select('*').order('sort');
      if (!mounted) return;
      if (loadError) setError(loadError.message);
      else setProducts(data);
      try {
        const inFlight = await findPaymentInFlight();
        if (mounted && inFlight) setActive({ orderId: inFlight, autoStart: false });
      } catch (cause) {
        if (mounted) setError(cause instanceof Error ? cause.message : String(cause));
      }
    };
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  const categories = useMemo(() => [...new Set(products.map((p) => p.category))], [products]);
  const lines = products.filter((p) => cart[p.id]).map((product) => ({ product, quantity: cart[product.id] }));
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  const total = lines.reduce((sum, line) => sum + line.product.price_minor * line.quantity, 0);
  const currency = lines[0]?.product.currency ?? 'EUR';

  const change = (productId: string, delta: number): void =>
    setCart((current) => {
      const quantity = Math.min(99, (current[productId] ?? 0) + delta);
      const { [productId]: _removed, ...rest } = current;
      return quantity > 0 ? { ...rest, [productId]: quantity } : rest;
    });

  const charge = async (): Promise<void> => {
    setCharging(true);
    setError(null);
    try {
      const order = await createOrder(lines.map((line) => ({ productId: line.product.id, quantity: line.quantity })));
      setCart({});
      setActive({ orderId: order.id, autoStart: true });
    } catch (cause) {
      setError(isTillError(cause) ? cause.message : String(cause));
    } finally {
      setCharging(false);
    }
  };

  return (
    <>
      <header className="app-bar">
        <Logo height={28} />
        <span className="app-bar-divider" aria-hidden="true" />
        <span className="app-bar-title">Till</span>
        <div className="app-bar-end">
          <a className="app-bar-meta" href={DOCS_URL} target="_blank" rel="noreferrer">
            PayMe docs
          </a>
          <span className="app-bar-meta app-bar-email muted">{email}</span>
          <button type="button" className="btn btn-text btn-sm" onClick={() => void db().auth.signOut()}>
            <Icon name="sign-out" />
            <span className="app-bar-label">Sign out</span>
          </button>
        </div>
      </header>

      <div className={lines.length > 0 ? 'till till-with-bar' : 'till'}>
        <section className="products" aria-label="Products">
          {categories.map((category) => (
            <div key={category} className="category">
              <h2 className="section-label">{category}</h2>
              {category === 'Test outcomes' && (
                <p className="notice tone-info">
                  <Icon name="info" />
                  <span>
                    On the virtual terminal the last two digits of the amount pick the outcome. Ring these up on their
                    own. <a href={TEST_AMOUNTS_URL} target="_blank" rel="noreferrer">Test amounts</a>
                  </span>
                </p>
              )}
              <div className="tiles">
                {products
                  .filter((p) => p.category === category)
                  .map((product) => (
                    <button
                      type="button"
                      key={product.id}
                      className={cart[product.id] ? 'tile in-order' : 'tile'}
                      onClick={() => change(product.id, 1)}
                    >
                      <span className="tile-name">{product.name}</span>
                      <span className="tile-price num">{formatMoney(product.price_minor, product.currency)}</span>
                      {cart[product.id] && (
                        <span className="badge">
                          <span className="sr-only">In the order: </span>
                          {cart[product.id]}
                        </span>
                      )}
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </section>

        <aside id="order" className="card cart" aria-labelledby="order-title">
          <div className="cart-head">
            <h2 id="order-title">Order</h2>
            {count > 0 && <span className="badge">{count}</span>}
          </div>
          {lines.length === 0 ? (
            <p className="cart-empty">
              <Icon name="shopping-cart" large />
              Tap a product to add it.
            </p>
          ) : (
            <ul className="cart-lines">
              {lines.map(({ product, quantity }) => (
                <li key={product.id}>
                  <span className="cart-line-name">{product.name}</span>
                  <span className="stepper">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`One ${product.name} less`}
                      onClick={() => change(product.id, -1)}
                    >
                      <Icon name="minus" />
                    </button>
                    <span className="num">{quantity}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`One ${product.name} more`}
                      onClick={() => change(product.id, 1)}
                    >
                      <Icon name="plus" />
                    </button>
                  </span>
                  <span className="cart-line-total num">{formatMoney(product.price_minor * quantity, product.currency)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="total">
            <span className="section-label">Total</span>
            <strong className="num">{formatMoney(total, currency)}</strong>
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className="btn btn-primary btn-block cart-charge"
            disabled={lines.length === 0 || charging}
            onClick={() => void charge()}
          >
            <Icon name="contactless-payment" />
            {charging ? 'Creating order…' : `Charge ${formatMoney(total, currency)} on the terminal`}
          </button>
        </aside>

        <section className="history" aria-labelledby="orders-title">
          <h2 id="orders-title" className="section-label">
            Recent orders
          </h2>
          <OrdersList orders={orders} onOpen={(orderId) => setActive({ orderId, autoStart: false })} />
        </section>
      </div>

      {lines.length > 0 && (
        <div className="order-bar">
          {/* The order card announces the error; this copy keeps it in sight on phones. */}
          {error && (
            <p className="error" aria-hidden="true">
              {error}
            </p>
          )}
          <div className="order-bar-row">
            <a className="order-bar-link" href="#order" aria-label={`View order, ${count} items`}>
              <span className="badge">{count}</span>
              View order
            </a>
            <button type="button" className="btn btn-primary" disabled={charging} onClick={() => void charge()}>
              <Icon name="contactless-payment" />
              {charging ? 'Creating order…' : `Charge ${formatMoney(total, currency)}`}
            </button>
          </div>
        </div>
      )}

      {active && (
        <PaymentPanel
          key={active.orderId}
          orderId={active.orderId}
          autoStart={active.autoStart}
          onClose={() => setActive(null)}
        />
      )}
    </>
  );
}
