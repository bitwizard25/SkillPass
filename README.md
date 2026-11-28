# SkillPass

SkillPass decides who qualifies for a Navodaya Skills Mission certificate, gets that certificate to the candidate, and lets a person or a partner system check that it is genuine even when part of the platform is down.

## Requirements note

The mission needs four things that must keep working together:

1. A training centre uploads a batch. Bad rows are rejected with the exact row and field, and nothing from that file is saved.
2. District, quality, and state officers approve the batch under a pinned course rule. Two district officers must agree. A later rule change does not rewrite batches already pinned. Every decision records who acted, when, and which rule version applied.
3. Qualifying candidates receive one certificate. WhatsApp is tried first and SMS is used when WhatsApp fails. A crash halfway through a batch resumes with no missing and no duplicate certificates.
4. Anyone can verify a certificate without calling the workflow service. Cancelling or replacing a certificate updates that answer within seconds, tells every partner that had already checked it, and can be rebuilt from the issuance event ledger if the verification database and Redis are wiped.

The promises that must never happen are enforced in the services and covered by `invariant-01` through `invariant-07`: acting at the wrong stage or with an expired hand-over, two valid certificates for the same candidate and course, certifying a non-qualifier without a recorded state override, a cancelled or replaced certificate still looking genuine, a lost or double-processed event, a stranger reading another candidate's PDF or phone number, and a decision with no actor, time, or rule version.

## Architecture

```mermaid
flowchart LR
  subgraph clients
    Web[Web app :3000]
    Partner[Partner systems]
    Public[Public verifier]
  end

  subgraph workflow_ctx [Workflow :4001]
    WF[(workflow_db)]
  end

  subgraph issuance_ctx [Issuance :4002]
    IS[(issuance_db)]
    PDF[Certificate files]
  end

  subgraph verification_ctx [Verification :4003]
    VE[(verification_db)]
    Redis[(Redis)]
  end

  subgraph notification_ctx [Notification :4004]
    NO[(notification_db)]
  end

  Mock[Mock providers :4010]
  Bus[RabbitMQ topic skillpass.events]

  Web --> WF
  Public --> VE
  Partner --> VE
  WF --> Bus
  Bus --> IS
  Bus --> VE
  Bus --> NO
  IS --> PDF
  VE --> Redis
  NO --> Mock
  VE -. rebuild reads ledger .-> IS
```

## Service boundaries

Each service owns one Postgres database. There are no cross-database queries or joins.

| Service | Port | Database | Owns |
| --- | --- | --- | --- |
| workflow | 4001 | `workflow_db` | Users, courses, rule versions, batches, approvals, delegations, correction requests, cancellation requests |
| issuance | 4002 | `issuance_db` | Issuance jobs, certificate aggregates, PDF paths, append-only `certificate_events` ledger |
| verification | 4003 | `verification_db` | Public read model, partner API keys, partner lookup history, Redis cache |
| notification | 4004 | `notification_db` | WhatsApp/SMS deliveries, partner webhook deliveries and retries |
| mock-providers | 4010 | none | WhatsApp, SMS, and partner webhook stand-ins, plus a chaos switch for tests |
| web | 3000 | none | Officer and public UI |

Workflow does not store certificate PDFs. Issuance does not decide who qualifies. Verification does not call workflow or issuance on the public verify path. It only calls issuance when an operator runs rebuild.

## Event flow

Every state change that other services must hear about is inserted into `outbox_events` in the same database transaction as the state change. A poller publishes the envelope to the `skillpass.events` topic exchange. Consumers insert `event_id` into `processed_events` (primary key) in the same transaction as their own write, so a restart cannot apply the same event twice.

| Event | Publisher | Consumers |
| --- | --- | --- |
| `batch.submitted` | workflow | audit / operations |
| `batch.decision_recorded` | workflow | audit / operations |
| `batch.escalated` | workflow | SLA hand-off |
| `batch.approved` | workflow | issuance enqueues qualifying candidates and prints certificates |
| `certificate.issued` | issuance | verification projection, notification delivery |
| `certificate.cancel_requested` | workflow | issuance marks the certificate cancelled |
| `certificate.cancelled` | issuance | verification projection, then partner webhooks |
| `certificate.correction_approved` | workflow | issuance mints a replacement |
| `certificate.replaced` | issuance | verification projection, then partner webhooks |
| `partner.webhook_required` | verification | notification HMAC delivery with retry |
| `delivery.status_updated` | notification | audit |

`batch.approved` carries the qualifying candidate list because issuance is not allowed to read `workflow_db`. A candidate who failed the pinned rule is omitted unless a state officer has recorded an override and a reason.

## Technical decisions

- **Transactional outbox and inbox.** The broker is not the system of record. Postgres commits the business row and the event together. `processed_events` makes consumers idempotent across restarts.
- **Four databases.** A verification outage cannot lock the approval tables, and a workflow deploy cannot take public verify down.
- **Rule version pinned on upload.** Raising the pass mark inserts rule version N+1. Batches already uploaded keep version N, and each decision echoes that version.
- **District quorum is 2, under a row lock.** `SELECT … FOR UPDATE` wraps the approval insert, the count, and the stage change, so two officers approving together move the batch forward once.
- **Large batches (50 or more candidates) stop at quality review** before the state office.
- **SLA watchdog.** An overdue batch assigned to an officer is moved to that officer's active delegate. If there is no delegate, it is escalated to state review and `batch.escalated` is written.
- **Redis only as a cache and a per-partner rate limiter.** The verification answer is rebuilt from `certificate_events`. Flushing Redis cannot change the answer after rebuild.
- **HMAC webhooks.** `X-SkillPass-Signature` is `t=<unix>,v1=<hex>` over `<timestamp>.<rawBody>` using SHA-256. Comparison uses `timingSafeEqual`.
- **Download access.** A PDF needs a short-lived HMAC (`token` + `exp`) or a candidate JWT whose `candidateId` matches the certificate. Public and partner JSON never include phone or marks.

## AI usage and how the output was verified

Cursor agents (Grok) drafted and edited the services, the end-to-end tests, and these documents. Nothing was accepted on the model's word alone.

Verification is the live stack, not mocks of Postgres, Redis, or RabbitMQ:

```bash
docker compose up --build -d
pnpm test:all
```

`pnpm test:all` runs each service's Vitest suite and then `tests/e2e/skillpass.e2e.test.ts` against the containers. The eighteen tests are `moment-01` … `moment-11` and `invariant-01` … `invariant-07`. They log in as seeded users, upload files, approve batches, stop the workflow container, wipe `verified_certificates` and Redis, and read the real databases.

## Known limitations and next steps

- Internal routes (`/internal/jobs/*`, `/internal/events`, `/internal/rebuild`, `/internal/deliveries/*`, `/internal/webhooks/*`) have no authentication. They must stay on a private network. Next step: a mesh identity or shared internal token.
- PDFs live on one Docker volume (`cert_storage`). A second issuance replica would not see them. Next step: object storage with the same HMAC download check.
- Public verify reports `ISSUED` for a certificate projected from the ledger. Issuance stores the aggregate as `VALID`. Both mean genuine. `CANCELLED` and `REPLACED` do not. Next step: one public vocabulary if partners need the word `VALID`.
- Notification inserts `processed_events` before the provider accepts the message. A crash in that gap needs the inbox row removed before that event can be retried. Next step: claim the send inside the same transaction as the delivery row, and treat provider success as a separate retry state.
- The compose file runs one replica of each service. The scaling plan is in `DEPLOYMENT.md` and is not turned on here.
- "Officer on leave" is an active delegation plus the SLA watchdog, not a leave calendar.
- Partner rate-limit counters live in Redis. Flushing Redis resets them. It does not change certificate answers after rebuild.
- The mock provider's chaos switch is for tests. Do not ship it in production.

Seeded password for every demo user is `password123`. Partner keys are `partner-alpha-key` and `partner-beta-key`. See `SETUP.md` to run it and `DEPLOYMENT.md` for production shape. The HTTP contract is `docs/openapi.yaml`.
