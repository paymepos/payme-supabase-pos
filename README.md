# PayMe Supabase till

A till built on Supabase that takes card payments on a PayMe terminal. PayMe (paymepos.com) is a Dutch payment provider: one API for card terminals, online checkout and payment links.

<!-- GIF: tap a product, Charge, the terminal approves, the order turns paid. Recorded at launch. -->

Vite + React + TypeScript, Supabase Postgres with RLS, Supabase Edge Functions and Realtime. The payment runs on PayMe's virtual terminal, so you need no hardware and no account.

## Run it in two minutes, no account needed

You need Node 22.18 or later and Docker.

```sh
npm install
npx supabase start             # Supabase on your machine, in Docker
npm run setup                  # a free PayMe test client with a virtual terminal, a staff user, keys in .env
npx supabase functions serve   # the edge functions; keep it running in a second terminal
npm run dev                    # the till on http://localhost:5173
```

Sign in as `staff@example.com` with the `STAFF_PASSWORD` from `.env`. Tap a product, then **Charge**. The virtual terminal approves after about 3 seconds and the order turns paid.

`npm run setup` prints a claim link for the test client. Open it within 7 days to keep the client and its keys; unclaimed test clients are deleted.

## Try every outcome

On the virtual terminal the last two digits of the amount pick the outcome, so the till has four test products. Ring each one up on its own.

| Product | Amount | What happens |
|---|---|---|
| Test: approved | 10.00 | Paid after about 3 seconds |
| Test: declined | 10.05 | Declined; **Try again** starts a new attempt |
| Test: not charged | 10.10 | Never reaches the terminal; nothing is charged |
| Test: slow, try Cancel | 10.30 | Approved after 60 seconds, unless you press **Cancel payment** first |

The café products always end in 00 or 50, so they are always approved. `npm run e2e` rings up all four test products through the edge functions and checks each outcome. `npm run verify` asks PayMe whether the Point of Sale integration is done.

## How it works

```
Till (React)  ── create_order() ─────────────────▶ Postgres: the total comes from the products table
     │
     ├── start-terminal-payment ──▶ PayMe ──▶ terminal
     ├── follow-payment (held read, up to 25 s) ◀── PayMe
     │
     └── Realtime ◀── payments table ◀── payme-webhook ◀── PayMe: terminalPayment.updated
```

- **One payment per order, never two.** Each attempt stores its `Idempotency-Key` on the order before the start is sent. A start that times out, or a till that reloads mid-payment, sends the same key again and gets the same payment back. See [Start a payment](https://www.paymepos.com/docs/guides/point-of-sale-payments#start-a-payment) and [Recover after a restart](https://www.paymepos.com/docs/guides/point-of-sale-payments#recover-after-a-restart).
- **Following works without a public URL.** While a payment runs, the till calls `follow-payment`, which holds the read at PayMe until the payment changes. That is all you need on your own machine. See [Follow the payment](https://www.paymepos.com/docs/guides/point-of-sale-payments#follow-the-payment).
- **Webhooks catch what happens later.** Once deployed, PayMe calls `payme-webhook` on every change, such as a late approval after a decline. The function checks the Standard Webhooks signature on the raw body, stores the event once per `webhook-id`, answers at once, then reads the payment from the API with the till's own key. A test payment can never mark a real order paid. See [Receiving webhooks](https://www.paymepos.com/docs/guides/webhooks).
- **The highest version wins.** Reads, events and Realtime updates can arrive out of order. `apply_terminal_payment` keeps the highest `version`, and a paid payment marks its order paid.
- **Staff only.** Only users with `app_metadata.role` set to `staff` can use the till, and only the service role can set it: `npm run setup` and `npm run deploy` create such a user. RLS, `create_order` and the edge functions all check the role, so an account someone makes on their own gets nothing. Staff read through RLS; all writes go through `create_order` and the edge functions.

| Where | What |
|---|---|
| [`supabase/functions/_shared/payme.ts`](supabase/functions/_shared/payme.ts) | The PayMe client, for Deno and Node; every call comes from [`@paymepos/node`](https://github.com/paymepos/paymepos-node) |
| [`supabase/functions/`](supabase/functions) | `start-terminal-payment`, `follow-payment`, `cancel-payment`, `payme-webhook` |
| [`supabase/migrations/`](supabase/migrations) | Tables, RLS, `create_order`, `apply_terminal_payment`, Realtime |
| [`src/hooks/use-terminal-payment.ts`](src/hooks/use-terminal-payment.ts) | Starts, follows and cancels the payment of one order in the till |
| [`scripts/`](scripts) | `setup`, `deploy`, `verify`, `e2e` |

## Deploy to a Supabase project

Webhooks need a public URL, so they work once the functions run on a hosted Supabase project.

```sh
npx supabase login
SUPABASE_PROJECT_REF=<project ref> SUPABASE_DB_PASSWORD=<database password> npm run deploy
```

`npm run deploy` applies the migrations and the seed, deploys the functions, subscribes `payme-webhook` to `terminalPayment.updated`, sets the function secrets and creates the staff user. It then prints how to build the till for that project. Sign-up is off only on your machine; on the hosted project, also switch it off under Authentication in the Supabase dashboard.

## Using a coding agent

This repo carries [AGENTS.md](AGENTS.md) and a [Claude Code skill](.claude/skills/payme/SKILL.md), so an agent that opens it already knows the steps. Starting from scratch elsewhere? Paste:

> Use PayMe (paymepos.com) for payments. Start by reading https://www.paymepos.com/docs/llms.txt and follow its quickstart: it gives you test keys without an account.

## Go live

1. Open the claim link from `npm run setup` to keep the test client, and finish onboarding in the PayMe dashboard.
2. Create a Point of sale key (`client.pos`) for the live environment under Developers, then API tokens.
3. Set `PAYME_POS_KEY` to the `live_` key and `PAYME_TERMINAL_UUID` to the terminal at your counter, then run `npm run deploy`. The `live_` key sends the till to the live platform; leave `PAYME_API_BASE_URL` unset.

Not in this sample: refunds (they cannot be tested on the virtual terminal; see [Refund a terminal payment](https://www.paymepos.com/docs/guides/point-of-sale-payments#refund-a-terminal-payment)), tips, receipts and online payments.

---

Docs: https://www.paymepos.com/docs · MIT licence · Not affiliated with HSBC PayMe, Payme (Uzbekistan) or payme.io.
