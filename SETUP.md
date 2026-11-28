# Setup

From a fresh clone to a seeded stack, the test suite, and a stopped workflow service while verification keeps answering.

## What you need

- Docker with Compose v2
- Node.js 22 or newer
- pnpm 9 or newer (the repo pins `pnpm@12.23.0` via Corepack)

```bash
corepack enable
corepack prepare pnpm@12.23.0 --activate
pnpm install
```

## One command for the stack

From the repository root:

```bash
docker compose up --build -d
```

On a brand-new machine this builds every service image and starts Postgres 16, Redis 7, and RabbitMQ 3. Postgres runs `infra/postgres/init-dbs.sql` once, creating `workflow_db`, `issuance_db`, `verification_db`, and `notification_db`.

Each service container then runs its own entrypoint:

| Container | On start |
| --- | --- |
| workflow | `migrate` then `seed` then the API and outbox poller |
| issuance | `migrate` then the API, consumers, and outbox poller |
| verification | `migrate` then `seed` (partner keys) then the API, consumers, and outbox poller |
| notification | `migrate` then the API, consumers, and webhook retry loop |
| mock-providers | API only |
| web | static UI on port 3000 |

Wait until the health checks pass:

```bash
docker compose ps
curl -fsS http://localhost:4001/health
curl -fsS http://localhost:4002/health
curl -fsS http://localhost:4003/health
curl -fsS http://localhost:4004/health
curl -fsS http://localhost:4010/health
```

## Seeded logins

Password for every user: `password123`

| Email | Role |
| --- | --- |
| centre.a@skillpass.local | Training centre A |
| centre.b@skillpass.local | Training centre B |
| district1.officer1@skillpass.local | District officer |
| district1.officer2@skillpass.local | District officer |
| district1.officer3@skillpass.local | District officer (delegate in the leave test) |
| quality@skillpass.local | Quality reviewer |
| state@skillpass.local | State officer |
| candidate1@skillpass.local | Candidate |
| candidate2@skillpass.local | Candidate |

Partner API keys: `partner-alpha-key`, `partner-beta-key`.

Courses seeded: `ELEC-101`, `PLUMB-101`, `WELD-101`, `HVAC-101`, `IT-101`, each with rule version 1 (75% attendance, 40% marks, practical required at 40).

Log in:

```bash
curl -s -X POST http://localhost:4001/api/v1/auth/login \
  -H "content-type: application/json" \
  -d "{\"email\":\"state@skillpass.local\",\"password\":\"password123\"}"
```

Open the UI at http://localhost:3000. Public verify is http://localhost:4003/api/v1/verify/{certificateNumber}.

## Run the tests

The unit tests talk to Postgres and Redis on localhost, so the compose stack must be up.

```bash
pnpm test:all
```

That is `pnpm -r test` plus the eighteen end-to-end tests in `tests/e2e/skillpass.e2e.test.ts`. To run only the end-to-end file:

```bash
pnpm test:e2e
```

## Stop one service and watch the others cope

Approve a batch first so there is something to keep (or use a certificate number already issued by the tests). Then:

```bash
docker compose stop workflow-service
curl -fsS http://localhost:4003/health
curl -fsS -H "X-API-Key: partner-alpha-key" \
  -H "content-type: application/json" \
  -d "{\"certificateNumbers\":[\"PASTE-A-REAL-NUMBER\"]}" \
  http://localhost:4003/api/v1/partner/verify/bulk
```

Public verify and the partner bulk API stay on port 4003. They do not call workflow. The approval rows stay in `workflow_db`, which is a different container from `workflow-service`.

Bring workflow back:

```bash
docker compose start workflow-service
```

Issuance, notification, Redis, and RabbitMQ were never stopped. Their outbox rows and pending jobs are still in Postgres.

## Stop everything

```bash
docker compose down
```

`docker compose down -v` also deletes the Postgres, Redis, RabbitMQ, and certificate volumes. The next `up` migrates and seeds again.
