-- The till: products, orders and the PayMe terminal payments that pay them.
--
-- Staff are users whose app_metadata.role is 'staff'. Only the service role can set app_metadata,
-- so a user who signs up on their own is never staff, even where sign-up is on.
-- Staff read everything through RLS. Writes go through two functions only:
--   create_order          called by the till; prices come from products, never from the browser
--   apply_terminal_payment called by the edge functions with the service role key

create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price_minor integer not null check (price_minor > 0),
  currency text not null default 'EUR' check (char_length(currency) = 3),
  category text not null default 'Menu',
  sort integer not null default 0
);

comment on column public.products.price_minor is 'Price in minor units: 350 is 3.50 euro.';

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'open' check (status in ('open', 'paid')),
  total_minor integer not null check (total_minor > 0),
  currency text not null check (char_length(currency) = 3),
  attempt_key uuid,
  terminal_payment_uuid uuid,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

comment on column public.orders.attempt_key is
  'Idempotency-Key of the current payment attempt. Stored before the start is sent, so a retry after a crash or timeout gets the same payment back.';
comment on column public.orders.terminal_payment_uuid is
  'PayMe terminal payment of the current attempt, once PayMe answered the start.';

create index orders_created_at_idx on public.orders (created_at desc);

create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid not null references public.products (id),
  name text not null,
  unit_price_minor integer not null check (unit_price_minor > 0),
  quantity integer not null check (quantity between 1 and 99)
);

create index order_lines_order_id_idx on public.order_lines (order_id);

-- One row per PayMe terminal payment, kept at its highest version.
create table public.payments (
  uuid uuid primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  status text not null,
  final boolean not null,
  can_retry boolean not null,
  version integer not null,
  amount_minor integer not null,
  currency text not null,
  reason text,
  environment text,
  late_approval boolean not null default false,
  possible_double_charge boolean not null default false,
  card_brand text,
  last_four text,
  payment_uuid uuid,
  webhook_received_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on column public.payments.uuid is 'The terminal payment uuid: used to read and cancel the payment.';
comment on column public.payments.payment_uuid is 'The ledger payment uuid: the one a refund takes. Null until the ledger has the payment.';
comment on column public.payments.webhook_received_at is 'When a terminalPayment.updated webhook confirmed the version stored in this row.';

create index payments_order_id_idx on public.payments (order_id);

-- PayMe webhook events as received, for deduplication on webhook-id.
create table public.webhook_events (
  id text primary key,
  type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text
);

-- True when the signed-in user is staff of this till.
create function public.is_staff()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce((auth.jwt() -> 'app_metadata' ->> 'role') = 'staff', false);
$$;

alter table public.products enable row level security;
alter table public.orders enable row level security;
alter table public.order_lines enable row level security;
alter table public.payments enable row level security;
alter table public.webhook_events enable row level security;

create policy "Staff read products" on public.products for select to authenticated using (public.is_staff());
create policy "Staff read orders" on public.orders for select to authenticated using (public.is_staff());
create policy "Staff read order lines" on public.order_lines for select to authenticated using (public.is_staff());
create policy "Staff read payments" on public.payments for select to authenticated using (public.is_staff());
-- webhook_events has no policy: only the service role reads and writes it.

-- Creates an order from product ids and quantities. The total comes from the products table.
-- items: [{ "productId": "<uuid>", "quantity": 2 }, ...]
create function public.create_order(items jsonb)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_order public.orders;
  v_matched integer;
  v_currencies integer;
begin
  if v_user is null or not public.is_staff() then
    raise exception 'Only staff can create orders' using errcode = '42501';
  end if;
  if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items) = 0 then
    raise exception 'An order needs at least one item' using errcode = '22023';
  end if;

  select count(*), count(distinct p.currency)
  into v_matched, v_currencies
  from jsonb_to_recordset(items) as w ("productId" uuid, quantity integer)
  join public.products p on p.id = w."productId"
  where w.quantity between 1 and 99;

  if v_matched <> jsonb_array_length(items) then
    raise exception 'Unknown product, or a quantity outside 1 to 99' using errcode = '22023';
  end if;
  if v_currencies <> 1 then
    raise exception 'All items of an order must share one currency' using errcode = '22023';
  end if;

  insert into public.orders (total_minor, currency, created_by)
  select sum(p.price_minor * w.quantity), min(p.currency), v_user
  from jsonb_to_recordset(items) as w ("productId" uuid, quantity integer)
  join public.products p on p.id = w."productId"
  returning * into v_order;

  insert into public.order_lines (order_id, product_id, name, unit_price_minor, quantity)
  select v_order.id, p.id, p.name, p.price_minor, w.quantity
  from jsonb_to_recordset(items) as w ("productId" uuid, quantity integer)
  join public.products p on p.id = w."productId";

  return v_order;
end;
$$;

-- Stores a terminal payment as PayMe returned it (API read, start or cancel answer).
-- Keeps the highest version: events and reads can arrive out of order. A paid payment
-- marks its order paid, also when it turns paid after it was final (a late approval).
-- Returns null for a payment whose reference is not an order of this till.
create function public.apply_terminal_payment(p jsonb, source text default 'api')
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order_id uuid;
  v_row public.payments;
begin
  select o.id into v_order_id from public.orders o where o.id::text = p ->> 'reference';
  if v_order_id is null then
    return null;
  end if;

  insert into public.payments as t (
    uuid, order_id, status, final, can_retry, version, amount_minor, currency, reason, environment,
    late_approval, possible_double_charge, card_brand, last_four, payment_uuid, webhook_received_at
  ) values (
    (p ->> 'uuid')::uuid,
    v_order_id,
    p ->> 'status',
    (p ->> 'final')::boolean,
    (p ->> 'canRetry')::boolean,
    (p ->> 'version')::integer,
    (p -> 'amount' ->> 'amount')::integer,
    p -> 'amount' ->> 'currency',
    p ->> 'reason',
    p ->> 'environment',
    coalesce((p ->> 'lateApproval')::boolean, false),
    coalesce((p ->> 'possibleDoubleCharge')::boolean, false),
    p -> 'result' ->> 'cardBrand',
    p -> 'result' ->> 'lastFour',
    (p ->> 'paymentUuid')::uuid,
    case when source = 'webhook' then now() end
  )
  on conflict (uuid) do update set
    status = excluded.status,
    final = excluded.final,
    can_retry = excluded.can_retry,
    version = excluded.version,
    reason = excluded.reason,
    environment = coalesce(excluded.environment, t.environment),
    late_approval = excluded.late_approval,
    possible_double_charge = excluded.possible_double_charge,
    card_brand = excluded.card_brand,
    last_four = excluded.last_four,
    payment_uuid = coalesce(excluded.payment_uuid, t.payment_uuid),
    -- Set when a webhook confirmed this version; a newer version from a read clears it.
    webhook_received_at = case
      when excluded.version > t.version then excluded.webhook_received_at
      else coalesce(excluded.webhook_received_at, t.webhook_received_at)
    end,
    updated_at = now()
  where excluded.version > t.version
     or (excluded.version = t.version and t.payment_uuid is null and excluded.payment_uuid is not null)
     or (excluded.version = t.version and t.webhook_received_at is null and excluded.webhook_received_at is not null)
  returning * into v_row;

  if not found then
    select * into v_row from public.payments where uuid = (p ->> 'uuid')::uuid;
  end if;

  if v_row.status = 'paid' then
    update public.orders
    set status = 'paid', paid_at = coalesce(paid_at, now())
    where id = v_order_id and status <> 'paid';
  end if;

  return v_row;
end;
$$;

revoke execute on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated;
revoke execute on function public.create_order(jsonb) from public, anon;
grant execute on function public.create_order(jsonb) to authenticated;
revoke execute on function public.apply_terminal_payment(jsonb, text) from public, anon, authenticated;
grant execute on function public.apply_terminal_payment(jsonb, text) to service_role;

-- The till listens to these two tables to show payment outcomes live.
alter publication supabase_realtime add table public.orders, public.payments;
