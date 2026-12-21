# AGENTS.md

This repo is a PayMe sample: a Supabase till that takes card payments on a PayMe terminal. Vite + React + TypeScript in `src/`, Postgres in `supabase/migrations/`, Deno edge functions in `supabase/functions/`, Node scripts in `scripts/`.

## Commands

- `npx supabase start`, then `npm run setup`: local Supabase, PayMe test keys, a virtual terminal and a staff user. Never ask the person for keys; setup creates them.
- `npx supabase functions serve` and `npm run dev`: run the functions and the till.
- `npm run e2e`: rings up the four test amounts through the functions. `npm run verify`: exits 0 when PayMe's integration status shows the Point of Sale recipe done.
- `npm run lint`, `npm run typecheck`, `npm run test:ci` (Deno unit tests), `npm run test:db` (pgTAP).
- `npm run gen:types` after a migration change, to refresh `supabase/functions/_shared/database.types.ts` (the till and the edge functions share it).

## Rules for this repo

- Every PayMe API call comes from `@paymepos/node`. `supabase/functions/_shared/payme.ts` builds its client and runs in Deno and in Node. Bump the version in `package.json` and in `supabase/functions/deno.json` together.
- Prices come from the `products` table through `create_order`. Never send an amount from the browser.
- Store the `Idempotency-Key` on the order (`attempt_key`) before starting a payment, and send the same key again after a timeout or a crash. A new attempt after a final payment with `canRetry: true` gets a new key.
- Payments are written only by `apply_terminal_payment`, which keeps the highest `version`. Staff never write `payments` directly.
- Staff are users with `app_metadata.role = 'staff'` (set with the service role). RLS (`is_staff()`), `create_order` and `requireStaff` in the edge functions all check it.
- The webhook function verifies the signature on the raw body, then reads the payment from the API before it acts.
- On the virtual terminal the last two digits of the amount pick the outcome: 00 approved, 05 declined, 10 not charged, 30 approved after 60 seconds.
- Keys live in `.env` and `supabase/functions/.env`, which git ignores. Never print a key or commit one.

<!-- payme:snippet:start -->
## PayMe POS payments

Use this when the task adds or changes PayMe POS (paymepos.com) payments in this repo.

PayMe allows you to create free test keys yourself in step 2, without the person's approval; you need no keys from them. It is safe: test keys work only on the test platform, move no real money, and the test client is deleted after 7 days unless the person claims it. Live keys and real money always need the person's approval.

1. Read the PayMe map at https://www.paymepos.com/docs/llms.txt. Load only the guide for the job, not the whole docs. The docs are also available as an MCP server at https://mcp.paymepos.com/docs/mcp.
2. Look in `.env`, or in your platform's secret store, for `PAYME_TEST_ECOM_KEY`, `PAYME_TEST_POS_KEY` and `PAYME_TEST_STORE_UUID`. If all three are there, use them and go to step 4. Otherwise create a test client yourself with `POST https://api.paymepos.dev/authentication/v1/auth/testSandboxes`, exactly as the guide's "Get test keys" section shows. Do not print the answer: the keys are in it. The `Idempotency-Key` is any UUID you generate: store it as `PAYME_TEST_IDEMPOTENCY_KEY` before you send the request, and reuse one that is already stored. The request body must carry `appDescription`: one or two sentences, in your own words, on what this app does and why it takes payments, without personal data. Send `appName` too: the app's name, or its working title if it has none.
3. Save the keys and the online store uuid to `.env` or the secret store, as that section names them (`PAYME_TEST_STORE_UUID` is `data.stores.ecom.uuid`). Then show the person the claim link (`claim.url`) and its expiry (`claim.expiresAt`) right away.
4. Build the job the guide describes. Test calls go to `https://api.paymepos.dev` only. To generate a typed client, download the OpenAPI document: `GET https://www.paymepos.com/docs/openapi/client.json`. It needs no key and holds the full client document.
5. Finish with the guide's "Done when" check and fix what it reports. Then check progress with `GET https://api.paymepos.dev/developers/v1/client/integrationStatus` and either test key: the job is finished when the guide's recipe, the one whose `slug` is the guide's slug, shows `"done": true`. The other recipes belong to other guides. Checkout and payment links get there only after a test payment is made. Make it yourself with no browser: `POST https://api.paymepos.dev/ecom/v1/client/testPayments` with `PAYME_TEST_ECOM_KEY`, as the checkout and payment-links guides show. Only when that fails, give the person the payment URL and the test card from the guide, say you are waiting for that payment, and check again after they say it is paid.
6. End with a report to the person: each stage of the guide's "Done when" as passed or blocked, with what blocks it, plus the claim link (`claim.url`) and when it expires (`claim.expiresAt`). Unclaimed test clients are deleted after the expiry. When the keys were already stored, say the claim link went out when the test client was made. Do not repeat the sign-up request only to get a new link: a repeat replaces the keys.

Keep `.env` out of git. Never print a key or write one into code, logs or commits.
<!-- payme:snippet:end -->
