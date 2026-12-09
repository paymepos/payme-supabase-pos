-- Products of the sample café. Safe to run more than once.
--
-- On the PayMe virtual terminal the last two digits of the amount pick the outcome:
-- 00 is approved, 05 declined, 10 never reaches the terminal, 30 is approved after 60 seconds.
-- Every other ending is approved like 00, so the café prices below always pass.
-- See https://www.paymepos.com/docs/guides/point-of-sale-payments.md#test-amounts
insert into public.products (id, name, price_minor, currency, category, sort) values
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b01', 'Espresso', 250, 'EUR', 'Menu', 10),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b02', 'Cappuccino', 350, 'EUR', 'Menu', 20),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b03', 'Flat white', 400, 'EUR', 'Menu', 30),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b04', 'Fresh mint tea', 300, 'EUR', 'Menu', 40),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b05', 'Croissant', 250, 'EUR', 'Menu', 50),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b06', 'Apple pie', 450, 'EUR', 'Menu', 60),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b07', 'Cheese sandwich', 650, 'EUR', 'Menu', 70),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b08', 'Orange juice', 400, 'EUR', 'Menu', 80),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b11', 'Test: approved', 1000, 'EUR', 'Test outcomes', 110),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b12', 'Test: declined', 1005, 'EUR', 'Test outcomes', 120),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b13', 'Test: not charged', 1010, 'EUR', 'Test outcomes', 130),
  ('6a1f0c52-0d2e-4c61-9b0a-1f2e3d4c5b14', 'Test: slow, try Cancel', 1030, 'EUR', 'Test outcomes', 140)
on conflict (id) do update set
  name = excluded.name,
  price_minor = excluded.price_minor,
  currency = excluded.currency,
  category = excluded.category,
  sort = excluded.sort;
