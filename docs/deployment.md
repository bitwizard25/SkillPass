# Deployment

Target load from the mission brief:

- 200,000 registered users, about 20,000 daily actives
- 800 batch approvals an hour, which is about 60,000 PDFs and 60,000 messages an hour
- 50 partner portals and about 2,000,000 certificate lookups a day

Those rates are peaks to design for, not the size of this compose file. The compose file is one replica of each process so a reviewer can run the moments on a laptop.

## Shape

```mermaid
flowchart TB
  subgraph edge
    CDN[Public verify and web]
    WAF[Partner API gateway]
  end

  subgraph app
    WF[workflow replicas]
    IS[issuance workers]
    VE[verification replicas]
    NO[notification workers]
  end

  subgraph data
    PG[(Postgres 16 — four databases)]
    RD[(Redis)]
    MQ[RabbitMQ quorum queues]
    OBJ[Object storage for PDFs]
  end

  CDN --> VE
  CDN --> WF
  WAF --> VE
  WF --> PG
  IS --> PG
  VE --> PG
  NO --> PG
  VE --> RD
  WF --> MQ
  IS --> MQ
  VE --> MQ
  NO --> MQ
  IS --> OBJ
```

Public verify and the web app sit behind a CDN. Partner traffic sits behind an API gateway that still forwards `X-API-Key`; the service enforces the per-key Redis limit so one partner's 429 cannot queue behind another partner's requests.

## Where to host it, and why

Run the pilot in one Indian region close to the state offices and the SMS/WhatsApp provider.

- **Managed Postgres 16** for all four databases on one instance at the start (separate databases, not separate engines). Backups, point-in-time recovery, and failover matter more than four servers. Split `issuance_db` onto its own instance only when PDF-hour writes compete with approval transactions.
- **Managed Redis** for the verify cache and the partner rate-limit sorted sets. It is a cache. Losing it is a latency hit, not a wrong answer, because rebuild and the database remain.
- **RabbitMQ** (CloudAMQP or a 3-node quorum in the same VPC). Queues are durable. The outbox in Postgres is what survives a broker outage.
- **Object storage** (S3-compatible) for PDFs, with the existing HMAC download check in front. The compose volume is the laptop stand-in.
- **A small container platform** (ECS, Cloud Run, or a single Kubernetes namespace) for the four stateless services. Workflow, verification, and the web app scale on CPU. Issuance and notification scale on queue depth.

A single VM running this compose file is enough for a district pilot. It is the wrong place for 60,000 PDFs an hour, because one issuance process and one disk cannot keep that rate or survive a host failure.

## Horizontal scaling and clearing a backlog

| Work | How it scales | Backlog |
| --- | --- | --- |
| Approvals and uploads | More workflow replicas. The district lock is a row lock in Postgres, so extra replicas do not double-approve. | `batches` stuck past `sla_deadline_at`. The watchdog in every replica is safe because it locks the batch row. |
| PDFs | More issuance replicas. Each job is claimed by moving it from `PENDING` to completed inside the certificate transaction. Pending rows are the backlog. | `SELECT` pending jobs and run `processPendingJobs`. A replica that dies leaves those rows `PENDING`. |
| Lookups | More verification replicas behind a load balancer. Redis absorbs repeat reads. 2,000,000 lookups/day is about 25/second average and a few hundred per second at peak, which is one small service plus Redis. | None. The read model is derived. If it is empty, `POST /internal/rebuild` replays `certificate_events`. |
| Messages and webhooks | More notification replicas. `processed_events` stops two workers sending the same certificate twice. Webhook rows in `RETRYING` are the backlog. | The retry loop uses exponential backoff. A recovered partner drains its own rows without blocking other partners. |

800 batches/hour at about 75 qualifying candidates is 60,000 PDFs/hour, about 17 certificates a second. One Node process rendering PDFs will not hold that. Plan on a pool of issuance workers (start with 8) and object storage. The job table is the buffer: approval can finish even when printing is behind.

## Seven failure scenarios

1. **Bad upload.** Validation runs before any candidate insert. A file with a bad phone on row 2 and a missing name on row 3 returns HTTP 422 with those row and field errors, and the batch stays empty. Covered by `moment-01`.
2. **Two district officers approve at the same instant.** The batch row is locked. Both approvals are stored. The stage changes once. Covered by `moment-03`.
3. **WhatsApp is down.** Each qualifying candidate gets one delivery row. WhatsApp attempts fail, then exactly one SMS is sent. Covered by `moment-04`.
4. **Issuance crashes halfway through a 75-certificate batch.** Completed jobs are committed. Pending jobs remain. The next process run finishes the rest. Certificate numbers are unique. Covered by `moment-05`.
5. **Workflow container is stopped.** Public verify and partner bulk verify keep returning HTTP 200. Approval rows already committed in `workflow_db` are still there when the container starts again. Covered by `moment-06`.
6. **A partner webhook endpoint is offline.** Verification still records the cancellation. Notification keeps the webhook in `RETRYING` and delivers a signed body after the partner returns. Other partners are not delayed by that queue. Covered by `moment-07`.
7. **`verified_certificates` and Redis are wiped.** `POST /internal/rebuild` truncates the read model, drops the cert cache, and replays the issuance ledger. The public answer matches the pre-wipe answer. Covered by `moment-11`.

Officer leave is the related people-failure: an overdue batch assigned to an officer moves to an active delegate, or to state review when there is no delegate (`moment-09`).

## Partner API protection

- Authentication is `X-API-Key`. The service stores only the SHA-256 of the key.
- Bulk verify accepts at most 1,000 certificate numbers per request.
- Each partner has `rate_limit_per_min`. The counter is a Redis sorted set named `rl:partner:<partnerId>` with a 60-second window. Over the limit the response is HTTP 429 with `Retry-After`. Another partner's key uses another Redis key, so it is not slowed down.
- The JSON body is the public certificate: number, status, candidate name, course, issued time, replacement pointer. Phone and marks are not selected.
- Webhooks are signed. See the verification snippet in `docs/openapi.yaml`. Retries are per delivery row, so one offline partner does not block the others.

## Certificate files and access control

Issuance writes the PDF and stores the path on the certificate row. The public API never returns that path.

`GET /api/v1/certificates/{certNo}/download` requires one of:

- `token` and `exp` query parameters. `token` is HMAC-SHA256 of `{certificateNumber}:{exp}` with the download secret. Expired or mismatched tokens are HTTP 403.
- `Authorization: Bearer` a candidate JWT whose `candidateId` (or `sub`) equals the certificate's candidate id. A different candidate is HTTP 403.

There is no anonymous download.

## Monitoring and alerting

Log with the existing Pino JSON logger and propagate `x-correlation-id` from HTTP into the outbox and the broker headers.

Alert on:

| Signal | Why |
| --- | --- |
| `/health` failing for any service | Process down. Verification down is a public incident. Workflow down is not, if verification is up. |
| `outbox_events.published_at` null older than 2 minutes | Broker or poller stuck. Approvals are safe; downstream is behind. |
| `issuance_jobs` in `PENDING` older than 10 minutes, or `FAILED` growing | PDF backlog or a poison candidate. |
| `certificate_deliveries` in `DLQ`, or webhook rows in `RETRYING` older than 15 minutes | Provider or partner outage. |
| Redis evictions, or verify p95 over 200 ms | Cache miss storm. The database is still correct. |
| Partner 429 rate per key | One portal is over its contract. Do not raise a global alarm unless many keys trip together. |
| Postgres replication lag, disk, and connection count | Shared fate of all four databases while they share one instance. |

## Rough monthly cost and trade-offs

Prices are order-of-magnitude for a single region in 2026, not a quote.

| Piece | Pilot (one district, compose-sized) | Design load (60k PDFs and messages per hour, 2M lookups/day) |
| --- | --- | --- |
| Postgres | $40–80 (one small managed node, four databases) | $200–400 (larger node, or issuance split out) |
| Redis | $15–30 | $40–80 |
| RabbitMQ | $0 on the same VM, or $30 managed | $50–100 |
| App compute | $40–80 (one VM) | $400–900 (workflow 2, verification 3, issuance 8, notification 4) |
| Object storage and egress | under $10 | $30–80 |
| SMS / WhatsApp | provider's tariff, not ours | the dominant cost; 60k messages/hour is a commercial contract |
| **Platform total, excluding messages** | **about $150–250** | **about $800–1,600** |

Trade-offs:

- One Postgres instance is cheaper and simpler, and it couples backup and failover. That is acceptable until issuance write volume shows up in approval latency.
- Redis in front of verify cuts database reads. It must not be treated as the source of truth. Rebuild exists because of that choice.
- Signing download URLs avoids a public bucket. It also means a leaked token works until `exp`. Keep the TTL at five minutes.
- Running issuance as competing workers clears a backlog without a separate scheduler. The cost is that PDF CPU is bursty; autoscale on pending-job age, not on CPU alone, or a quiet hour will scale to zero and the next 800 batches will queue.
- Keeping the mock provider out of production is mandatory. Real WhatsApp and SMS URLs replace `WHATSAPP_URL` and `SMS_URL`.
