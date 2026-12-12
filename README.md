# ChronosGrid — Distributed Job Scheduler with Observability Dashboard

A production-grade, multi-tenant distributed job scheduling platform ("alarm clock service for code") with leader election, fair queuing, retries with exponential backoff & jitter, dead-letter queue recovery, live SSE log streaming, OpenTelemetry tracing, Prometheus metrics, and a Grafana dashboard.

## Architecture

```
┌─────────────┐      ┌──────────────────────────────────────────┐
│ React + Vite│─SSE─▶│ Express API Server (:4000)               │
│ Dashboard   │◀────▶│ Auth (JWT & SHA-256 API Keys) + Swagger  │
└─────────────┘      └──────────────────┬───────────────────────┘
                                        │
        ┌───────────────────────────────┼───────────────────────────────┐
        ▼                               ▼                               ▼
┌───────────────┐             ┌───────────────────┐           ┌───────────────────┐
│ PostgreSQL 16 │             │ Redis 7           │           │ Scheduler Replicas│
│ Jobs, History,│◀─SKIP LOCKED│ Leader Lease Lock │◀─Elect────│ scheduler-1       │
│ Logs & Audits │             │ Fair Tenant Ring  │           │ scheduler-2       │
└───────────────┘             │ Delayed Retries   │           └───────────────────┘
        ▲                     │ DLQ & Log Pub/Sub │
        │                     └─────────┬─────────┘
        │                               │ Round-Robin Fair Dequeue
        │                               ▼
        │                     ┌───────────────────┐     ┌─────────────┐
        └────Batched Logs─────│ Worker Pool       │────▶│ Prometheus  │
             & Results        │ Timeouts, Retries │     │ & Grafana   │
                              └───────────────────┘     └─────────────┘
```

## Key Features

- **Distributed Leader Election & Exactly-Once Scheduling**: Multiple scheduler replicas compete for a Redis lease lock (`SET ... PX ... NX` + Lua atomic renewal/release). Only the leader polls PostgreSQL using `SELECT ... FOR UPDATE OF j SKIP LOCKED` and uses PostgreSQL's `NOW()` to eliminate clock drift.
- **Multi-Tenant Fair Queuing & Isolation**: Per-tenant Redis queues arranged in a round-robin ring (`queue:active_tenants`), enforcing both per-tenant concurrency caps and per-job concurrency limits atomically in Lua so heavy tenants cannot starve others.
- **Resilient Worker System**: Supports `http` webhooks, `compute` batch tasks, and `fail_test` workloads with `AbortController` timeouts, live cancellation via Redis Pub/Sub, exponential backoff + jitter retries, `execution_id` idempotency, and Dead-Letter Queue (DLQ) persistence.
- **Live Observability**: Real-time log streaming via Server-Sent Events (SSE) backed by Redis Pub/Sub (while batching PostgreSQL log inserts), Recharts live metrics, failure-rate threshold alerts, and CSV/JSON log export.
- **Prometheus, Grafana & OpenTelemetry**: `/metrics` endpoints on API server (`:4000/metrics`), schedulers (`:9101/metrics`), and workers (`:9102/metrics`), W3C `traceparent` propagation across `scheduler -> queue -> worker`, and a pre-provisioned Grafana dashboard.

## Monorepo Structure

- `client/` — React + TypeScript + Vite + Tailwind CSS observability dashboard
- `server/` — Express API, Swagger docs, PostgreSQL schema/migrations, Redis FairQueue, and Distributed Scheduler
- `worker/` — Distributed job consumer, executor, retry/DLQ handler, and batched log streamer
- `monitoring/` — Prometheus scrape config and Grafana provisioning + dashboard JSON

## Quick Start (Docker Compose — Recommended)

1. Copy `.env.example` to `.env` and set a strong `JWT_SECRET`.
2. Start the full stack (PostgreSQL, Redis, API Server, 2 Scheduler nodes, 2 Worker replicas, React Client, Prometheus, Grafana):

```bash
docker compose up --build -d
```

3. Access the services:
   - **Dashboard**: http://localhost:3000
   - **API & Swagger Docs**: http://localhost:4000/api/docs
   - **Prometheus**: http://localhost:9090
   - **Grafana**: http://localhost:3001 (login: `admin` / `admin`)

To scale workers horizontally:
```bash
docker compose up -d --scale worker=5
```

## Running Locally Without Docker (Dev Mode)

Ensure PostgreSQL 16+ and Redis 7+ are running locally, then:

```bash
npm install
npm run migrate --workspace=server
npm run dev:server
npm run dev:worker
npm run dev:client
```

### Running Prometheus & Grafana Locally
If running outside Docker, point `monitoring/prometheus.yml` targets to `host.docker.internal:4000`, `host.docker.internal:9101`, and `host.docker.internal:9102`, then run:
```bash
docker compose up -d prometheus grafana
```

## API Reference

Interactive Swagger UI is available at `/api/docs`. Core endpoints:

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Public | Register user & create tenant workspace |
| `POST` | `/api/auth/login` | Public | Login and receive JWT |
| `GET/POST` | `/api/auth/api-keys` | JWT | List or create hashed API keys |
| `GET/POST` | `/api/jobs` | JWT / API Key | List (filtered) or create `cron` / `interval` / `one_off` job |
| `GET/PATCH/DELETE` | `/api/jobs/:id` | JWT / API Key | Inspect, update, or delete job |
| `POST` | `/api/jobs/:id/trigger` | JWT / API Key | Trigger immediate manual execution |
| `POST` | `/api/jobs/:id/pause` | JWT / API Key | Pause job (`resume`, `disable` also available) |
| `GET` | `/api/executions/:id/logs` | JWT / API Key | Fetch logs (`?format=csv` or `?format=json`) |
| `GET` | `/api/executions/:id/logs/stream` | JWT | Live SSE log stream |
| `POST` | `/api/executions/:id/cancel` | JWT / API Key | Cancel queued or running execution |
| `GET` | `/api/metrics/summary` | JWT / API Key | Live KPIs, failure alert status, 24h series |
| `GET` | `/api/metrics/usage` | JWT / API Key | Tenant concurrency quota & usage report |
| `GET/PATCH` | `/api/admin/tenants` | Admin | View all tenants, suspend/reactivate, update quotas |
| `GET` | `/api/admin/dlq` | Admin | Inspect Dead-Letter Queue executions |
| `POST` | `/api/admin/dlq/:id/requeue` | Admin | Re-queue a dead-letter execution |
| `GET` | `/api/admin/health` | Admin | Cluster health, leader node, active workers |

## Testing & Load Testing

```bash
# Unit tests (scheduler, leader election, retry backoff & jitter)
npm test

# Integration test (requires running Postgres & Redis)
RUN_INTEGRATION_TESTS=true npm test --workspace=server

# 10,000-job scheduler load test (requires running Postgres & Redis)
npm run test:load
```
