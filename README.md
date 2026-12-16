# Shifty Player management platform

Great teams need a flexible team management solution that provides a simple way to manage programs, clinics and training for youth sports.  Connect parents, players and coaches in one place.

## Getting Started

First, run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Organization URLs

`/` lists the organizations. Each organization lives under `/o/<slug>` (the sample one is `/o/shifty-player`), with `/programs`, `/clinics`, `/showcases`, `/register` and `/admin` beneath it. Parents manage their family across organizations at `/account`. Old URLs such as `/programs`, `/dashboard` and `/player` redirect to their new homes.

![Shifty player registration](images/shifty-programs.png)

## Build commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with hot reload on port 3000. |
| `npm run build` | Production build (`next build`) into `.next/`. |
| `npm start` | Serves the production build on port 3000. Run `npm run build` first. |
| `npm run lint` | ESLint. |

To build and run a production version locally:

```bash
npm run build
npm start
```

Notes:

- The build reads `.env.local` the same way `npm run dev` does, so set your environment variables before building (see [`.env.example`](.env.example)).
- Pass `PORT=4000 npm start` to serve on a different port.
- Set `NEXT_DIST_DIR` to build somewhere other than `.next/`, for example `NEXT_DIST_DIR=.next-prod npm run build`. Use this when `npm run dev` is running, because a build into `.next/` can break the dev server.

## Dev container

[`.devcontainer/devcontainer.json`](.devcontainer/devcontainer.json) sets up a Node 22 environment with dependencies and Playwright's Chromium installed. In VS Code, run **Dev Containers: Reopen in Container** (requires Docker and the Dev Containers extension). Ports 3000 (app) and 3100 (e2e server) are forwarded.

- `node_modules` lives in a Docker volume, separate from your host copy. If dependencies change, run `npm ci` inside the container.
- `.env.local` is part of the mounted workspace, so the container uses the same MongoDB, HubSpot and Stripe settings as your host. Leave `MONGODB_URI` unset to use the in-memory store.

## Tests

- `npm test` — Vitest unit tests.
- `npm run test:e2e` — Playwright. It starts its own dev server on port 3100 (build output in `.next-e2e/`), so it can run while `npm run dev` is up on 3000. That server ignores the MongoDB, HubSpot and Stripe values in `.env.local`: tests use the in-memory store and demo checkout, and never touch real data.

## MongoDB persistence

Registration data (programs, clinics, players) and auth accounts live in **MongoDB** when `MONGODB_URI` is set. Without it, the server uses an **in-memory** store (fine for local/CI; data resets when the process restarts).

1. Create a free cluster in [MongoDB Atlas](https://www.mongodb.com/cloud/atlas).
2. Database Access → create a user; Network Access → allow your IP (or `0.0.0.0/0` for local demos).
3. Copy [`.env.example`](.env.example) values into `.env.local`:
   - `MONGODB_URI` — Atlas connection string
   - `MONGODB_DB` — database name (default `shifty`)
4. Restart `npm run dev`. The first request seeds sample programs/players and demo users (`user@demo.com` / `admin@demo.com`).
5. Reset data anytime in development: `POST /api/admin/seed` (disabled in production)

Auth uses httpOnly session cookies (`shifty_session`); passwords are bcrypt-hashed in the `users` collection.

## Deploying the organizations data layer

Registration data is now stored per organization, so existing databases need a one-time migration. The new app refuses to serve registration data until it has run. In order:

0. Rehearse on a copy first. The Mongo store has only been exercised by the in-memory tests, so prove it against real data before touching production:
   ```bash
   mongodump --uri "$PROD_MONGODB_URI" --out ./dump
   mongod --dbpath ./scratch-db --port 27018            # scratch server, in another terminal
   mongorestore --uri mongodb://localhost:27018 ./dump
   export MONGODB_URI=mongodb://localhost:27018 MONGODB_DB=<prod db name>
   npm run migrate:orgs                                 # exported vars win over .env.local
   npm run dev                                          # same shell, so it uses the scratch DB
   ```
   Check that the migration prints the scratch host and database, then click through the admin dashboard and financials and compare players, sessions, payment status and orders with production. Only then continue with production.
1. Stop the app or put it in maintenance mode. The old version rewrites programs, sessions and players on every save, so it would undo or race the migration.
2. Back up the database (e.g. `mongodump`).
3. Run `npm run migrate:orgs` (reads `.env.local`).
4. Confirm the printed report shows `legacyPlayersRemaining: 0`. If not, rerun it; reruns are safe.
5. Deploy the new version.

## Registration chat agent

A LangChain agent can help parents choose a program, clinic weeks and gear. It is off unless `CHAT_AGENT_ENABLED=true`, only recommends (checkout is unchanged), and sends the model nothing but each child's grade and level. Use Ollama locally and Anthropic when deployed. See [Chat agent](docs/deploy-digitalocean.md#chat-agent-optional) and `.env.example`.

### Debugging with LangSmith Studio

[Studio](https://docs.langchain.com/oss/javascript/langchain/studio) runs the agent in the browser so you can watch each model and tool call, edit the prompt and replay from any step.

1. Add `LANGSMITH_API_KEY` and `LANGSMITH_TRACING=true` to `.env.local` (free LangSmith account). Set `CHAT_AGENT_PROVIDER=ollama` to run it against a local model.
2. Run `npx @langchain/langgraph-cli dev` (Node 20). It opens Studio against `http://localhost:2024`.

[`langgraph.json`](langgraph.json) points Studio at [`lib/chat-agent/studio.ts`](lib/chat-agent/studio.ts), which builds the real agent (`buildRegistrationAgent` in `agent.ts`) over a made-up parent, child and program fixture, so no real player data is sent. Edit the fixture there to test other scenarios. `.langgraph_api/` is the local server state and is git-ignored.

Setting `LANGSMITH_TRACING=true` on the running app also traces real requests (grade and level plus the parent's chat text), so leave it off in production unless you intend that.

## Stripe payments (test mode)

Parent clinic checkout uses [Stripe Payment Element](https://docs.stripe.com/payments/payment-element) when keys are configured. Without `STRIPE_SECRET_KEY`, the app keeps a **demo card form** so local/CI Playwright tests keep working.

1. Copy [`.env.example`](.env.example) to `.env.local` and set test keys from the [Stripe Dashboard](https://dashboard.stripe.com/test/apikeys):
   - `STRIPE_SECRET_KEY` — `sk_test_…`
   - `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` — `pk_test_…`
   - `STRIPE_WEBHOOK_SECRET` — from `stripe listen` (below)
2. Restart `npm run dev` after changing env.
3. Forward webhooks locally:
   ```bash
   stripe listen --forward-to localhost:3000/api/stripe/webhook
   ```
   Paste the printed `whsec_…` into `.env.local` as `STRIPE_WEBHOOK_SECRET`.
4. Pay with test card `4242 4242 4242 4242` (any future expiry, any CVC, any ZIP).

On the registration payment page, parents can optionally add **team gear** (t-shirt / shorts) to the same checkout. The PaymentIntent amount is tuition (`$460`) plus server-priced swag; the order snapshot is stored on the player as `merchandiseOrder`.

Flow: create PaymentIntent → confirm Payment Element → server `confirm-enrollment` **persists the verification request** and returns `pending` immediately. A background worker (`instrumentation.ts` boots `lib/payment-verification.ts`) retrieves the PaymentIntent from Stripe, validates it, enrolls in MongoDB with retries, and records the final status (`pending → verified → enrolled`, or `failed` after `PAYMENT_VERIFICATION_MAX_ATTEMPTS`). The webhook enqueues the same idempotent job instead of enrolling inline. Clients poll `GET /api/payments/[paymentIntentId]/status` for the outcome and can re-enqueue failures via `POST /api/payments/[paymentIntentId]/retry`.

Paid enrollments still increment Prometheus series via `/api/metrics/events` (and the webhook) — see Metrics below.

## Metrics (Prometheus / Grafana)

Application logs use winston (`lib/logger.ts`): they print to the console and, when OpenTelemetry is enabled, are also shipped to the collector over OTLP/HTTP (use the collector's HTTP port, 4318, with `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`). Every `/api/*` call is logged by `proxy.ts`. Never log request bodies, names, emails or whole error objects; use `errorFields()`. See the [logging design](docs/superpowers/specs/2026-12-11-winston-otel-logging-design.md).

For the OpenTelemetry → collector → Splunk Enterprise pipeline, see the
[collector and staging validation runbook](observability/otel-splunk-runbook.md).
It includes the gateway template, guarded disposable-staging browser command,
checkout latency/error comparison, and live acceptance checklist.

The app exposes Prometheus metrics for an **existing** Prometheus/Grafana stack (for example on another machine’s Kubernetes cluster). No local Prometheus/Grafana containers are required.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/metrics` | Prometheus scrape (text exposition format) |
| `POST /api/metrics/events` | Ingest demo events (`registration_started`, `payment_succeeded`, `payment_failed`) |

Useful series:

- `shifty_registrations_total` — continue-to-payment starts
- `shifty_payments_total{status="succeeded\|failed"}` — checkout outcomes
- `shifty_clinic_enrollments_total` — successful paid enrollments
- Default Node process metrics from `prom-client`

### Wire Prometheus (Docker Compose + ConfigMap)

Keep `npm run dev` running so `GET http://localhost:3000/api/metrics` works on the host.

#### A) Prometheus in **Docker Compose** (same machine as the app)

1. Add a scrape job that targets the host via `host.docker.internal:3000` (see [`observability/docker-compose-prometheus.yml`](observability/docker-compose-prometheus.yml)).
2. Ensure the Prometheus service has host access, e.g. `extra_hosts: ["host.docker.internal:host-gateway"]`.
3. Recreate/reload Prometheus, then open **http://localhost:9090/targets** and confirm `shifty-player` is **UP**.

#### B) Prometheus in **minikube** with a **ConfigMap** for `prometheus.yml`

1. From minikube, confirm the host app is reachable:
   ```bash
   minikube ssh -- curl -sS http://host.minikube.internal:3000/api/metrics | head
   ```
2. Edit your Prometheus ConfigMap and append this job under `scrape_configs` (full fragment: [`observability/prometheus-scrape-example.yml`](observability/prometheus-scrape-example.yml)):
   ```yaml
   - job_name: shifty-player
     scrape_interval: 15s
     metrics_path: /api/metrics
     scheme: http
     static_configs:
       - targets: ["host.minikube.internal:3000"]
         labels:
           app: shifty-player
           env: local
   ```
3. Apply and reload:
   ```bash
   kubectl -n <namespace> apply -f <your-prometheus-configmap>.yaml
   # Prefer lifecycle reload if enabled:
   curl -X POST http://<prometheus-ui>/-/reload
   # Or restart the Prometheus pod/deployment
   kubectl -n <namespace> rollout restart deploy/<prometheus-deployment>
   ```
4. Prometheus UI → **Status → Targets** → `shifty-player` **UP**.
5. Grafana (pointed at that Prometheus) → query `shifty_payments_total`.

**Target cheat sheet**

| Where Prometheus runs | Scrape target |
| --- | --- |
| Docker Compose on your Mac | `host.docker.internal:3000` |
| Pod inside minikube | `host.minikube.internal:3000` |

**Note:** Counters live in the Next.js process memory and reset when `next dev` restarts. This is for local/demo observability, not durable analytics.

## HubSpot CRM sync

Parents are synced to HubSpot (free CRM works) so you can run targeted marketing for renewals and upsells.

| When | What is sent |
| --- | --- |
| Parent signs up | Contact created/updated by email: name, `lifecyclestage=lead`, `shifty_marketing_opt_in`, `shifty_signup_date` |
| Clinic payment succeeds (webhook or confirm) | `lifecyclestage=customer`, player count, player grades, last program, last payment date and amount |
| Clinic payment succeeds (webhook or confirm) | Closed-won deal on the parent's contact: "Program – Surname", amount (tuition + swag), close date, program. Keyed by Stripe payment ID (`shifty_payment_id`), so retries never duplicate it |

Children's names, emails and other details are never sent to HubSpot.

**Setup**

1. In HubSpot: Settings → Integrations → Private Apps → create an app with scopes `crm.objects.contacts.read`, `crm.objects.contacts.write`, `crm.schemas.contacts.write`, `crm.objects.deals.read`, `crm.objects.deals.write`, `crm.schemas.deals.write`.
2. Add `HUBSPOT_ACCESS_TOKEN` to `.env.local` (and your hosting env vars).
3. Create the custom properties once: `HUBSPOT_ACCESS_TOKEN=pat-... node scripts/hubspot-setup.mjs`
4. Deals go to the default pipeline's `closedwon` stage. To use a dedicated "Registrations" pipeline, set `HUBSPOT_DEAL_PIPELINE` and `HUBSPOT_DEAL_STAGE` to its pipeline and closed-won stage IDs (Settings → Objects → Deals → Pipelines).
5. Build lists in HubSpot, e.g. *opted in AND lifecycle = lead* (signed up, never paid), *last payment date more than 10 months ago* (renewal/win-back), *player count ≥ 2* (sibling offers).

Syncs run with `after()` so they never slow down or break signup/checkout; failures are logged. Without the token the sync is skipped.
