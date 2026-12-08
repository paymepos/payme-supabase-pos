-- Database tests for the till. Run with: npm run test:db
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000aa', 'staff@example.test'),
  ('00000000-0000-4000-8000-0000000000bb', 'stranger@example.test');
insert into public.products (id, name, price_minor, currency) values
  ('00000000-0000-4000-8000-000000000001', 'Test espresso', 250, 'EUR'),
  ('00000000-0000-4000-8000-000000000002', 'Test croissant', 300, 'EUR'),
  ('00000000-0000-4000-8000-000000000003', 'Test dollar cookie', 200, 'USD');

-- Act as the signed-in staff member.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000000aa", "role": "authenticated", "app_metadata": {"role": "staff"}}', true);

select is(
  (select total_minor from public.create_order(
    '[{"productId": "00000000-0000-4000-8000-000000000001", "quantity": 2},
      {"productId": "00000000-0000-4000-8000-000000000002", "quantity": 1}]'::jsonb)),
  800,
  'create_order takes the total from the products, not from the browser'
);

select throws_ok(
  $$ select public.create_order('[{"productId": "00000000-0000-4000-8000-0000000000ff", "quantity": 1}]'::jsonb) $$,
  '22023', null, 'create_order refuses an unknown product'
);

select throws_ok(
  $$ select public.create_order('[{"productId": "00000000-0000-4000-8000-000000000001", "quantity": 0}]'::jsonb) $$,
  '22023', null, 'create_order refuses a quantity of 0'
);

select throws_ok(
  $$ select public.create_order('[{"productId": "00000000-0000-4000-8000-000000000001", "quantity": 1},
                                  {"productId": "00000000-0000-4000-8000-000000000003", "quantity": 1}]'::jsonb) $$,
  '22023', null, 'create_order refuses two currencies in one order'
);

select throws_ok(
  $$ insert into public.payments (uuid, order_id, status, final, can_retry, version, amount_minor, currency)
     select gen_random_uuid(), id, 'paid', true, false, 1, total_minor, currency from public.orders limit 1 $$,
  '42501', null, 'staff cannot write payments directly'
);

select throws_ok(
  $$ select public.apply_terminal_payment('{}'::jsonb) $$,
  '42501', null, 'staff cannot call apply_terminal_payment'
);

-- A user who signed up on their own has no staff role: no reads, no orders.
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000000bb", "role": "authenticated"}', true);
select is((select count(*)::integer from public.orders), 0, 'a signed-in user without the staff role reads no orders');
select is((select count(*)::integer from public.products), 0, 'a signed-in user without the staff role reads no products');
select throws_ok(
  $$ select public.create_order('[{"productId": "00000000-0000-4000-8000-000000000001", "quantity": 1}]'::jsonb) $$,
  '42501', null, 'a signed-in user without the staff role cannot create orders'
);

-- Anonymous visitors cannot create orders.
select set_config('request.jwt.claims', '{"role": "anon"}', true);
set local role anon;
select throws_ok(
  $$ select public.create_order('[{"productId": "00000000-0000-4000-8000-000000000001", "quantity": 1}]'::jsonb) $$,
  '42501', null, 'anonymous visitors cannot create orders'
);

-- The edge functions call apply_terminal_payment with the service role.
reset role;
set local role service_role;

insert into public.orders (id, total_minor, currency, created_by) values
  ('00000000-0000-4000-8000-0000000000c1', 800, 'EUR', '00000000-0000-4000-8000-0000000000aa'),
  ('00000000-0000-4000-8000-0000000000c2', 1040, 'EUR', '00000000-0000-4000-8000-0000000000aa');

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b1', 'reference', '00000000-0000-4000-8000-0000000000c1',
  'status', 'in_progress', 'final', false, 'canRetry', false, 'version', 1,
  'amount', jsonb_build_object('amount', 800, 'currency', 'EUR'), 'environment', 'test'));

select is(
  (select status from public.payments where uuid = '00000000-0000-4000-8000-0000000000b1'),
  'in_progress', 'apply_terminal_payment stores a new payment'
);

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b1', 'reference', '00000000-0000-4000-8000-0000000000c1',
  'status', 'paid', 'final', true, 'canRetry', false, 'version', 3,
  'amount', jsonb_build_object('amount', 800, 'currency', 'EUR'), 'environment', 'test',
  'result', jsonb_build_object('cardBrand', 'visa', 'lastFour', '1111')));

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b1', 'reference', '00000000-0000-4000-8000-0000000000c1',
  'status', 'in_progress', 'final', false, 'canRetry', false, 'version', 2,
  'amount', jsonb_build_object('amount', 800, 'currency', 'EUR'), 'environment', 'test'));

select is(
  (select status || ' v' || version from public.payments where uuid = '00000000-0000-4000-8000-0000000000b1'),
  'paid v3', 'an older version arriving late is ignored'
);

select is(
  (select status from public.orders where id = '00000000-0000-4000-8000-0000000000c1'),
  'paid', 'a paid payment marks the order paid'
);

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b1', 'reference', '00000000-0000-4000-8000-0000000000c1',
  'status', 'paid', 'final', true, 'canRetry', false, 'version', 3,
  'amount', jsonb_build_object('amount', 800, 'currency', 'EUR'), 'environment', 'test'), 'webhook');

select isnt(
  (select webhook_received_at from public.payments where uuid = '00000000-0000-4000-8000-0000000000b1'),
  null, 'a webhook confirming the same version is recorded'
);

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b1', 'reference', '00000000-0000-4000-8000-0000000000c1',
  'status', 'paid', 'final', true, 'canRetry', false, 'version', 4, 'possibleDoubleCharge', true,
  'amount', jsonb_build_object('amount', 800, 'currency', 'EUR'), 'environment', 'test'));

select is(
  (select webhook_received_at from public.payments where uuid = '00000000-0000-4000-8000-0000000000b1'),
  null, 'a newer version from a read clears the webhook confirmation of the older one'
);

-- The second order: refused first, then approved late.

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b2', 'reference', '00000000-0000-4000-8000-0000000000c2',
  'status', 'refused', 'final', true, 'canRetry', true, 'version', 2,
  'amount', jsonb_build_object('amount', 1040, 'currency', 'EUR'), 'environment', 'test'));

select is(
  (select status from public.orders where id = '00000000-0000-4000-8000-0000000000c2'),
  'open', 'a refused payment leaves the order open for a retry'
);

select public.apply_terminal_payment(jsonb_build_object(
  'uuid', '00000000-0000-4000-8000-0000000000b2', 'reference', '00000000-0000-4000-8000-0000000000c2',
  'status', 'paid', 'final', true, 'canRetry', false, 'version', 3, 'lateApproval', true,
  'amount', jsonb_build_object('amount', 1040, 'currency', 'EUR'), 'environment', 'test'));

select is(
  (select status from public.orders where id = '00000000-0000-4000-8000-0000000000c2'),
  'paid', 'a late approval marks the order paid after all'
);

select is(
  (select public.apply_terminal_payment(jsonb_build_object(
    'uuid', '00000000-0000-4000-8000-0000000000b3', 'reference', 'not-an-order-of-this-till',
    'status', 'paid', 'final', true, 'canRetry', false, 'version', 1,
    'amount', jsonb_build_object('amount', 100, 'currency', 'EUR')))).uuid,
  null, 'a payment of another reference is ignored'
);

-- Staff read what the functions wrote.
reset role;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-0000000000aa", "role": "authenticated", "app_metadata": {"role": "staff"}}', true);
select is(
  (select count(*)::integer from public.payments where uuid in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2')),
  2, 'staff can read the payments'
);

select * from finish();
rollback;
