# Arbio Ops Brain — Design Document (Layer 3 Operational Control Plane)

## 1. Exact Tech Stack Alignment with Arbio
Matches both Arbio's **Core Product Stack** and **Senior AI Engineer Stack** directly:
- **Core App:** **React + Express + TypeScript** (`Node.js 24`)
- **Relational DB:** **PostgreSQL** (`pg` adapter in `server/db/postgresAdapter.ts` via `DATABASE_URL` + Postgres-compatible zero-setup local SQLite mirror via `node:sqlite`)
- **Document & Vector DB:** **MongoDB Vector DB** (`mongodb` official driver in `server/db/mongoVectorStore.ts` supporting `$vectorSearch` via `MONGODB_URI`, with zero-setup MongoDB-compatible local vector index + Gemini `text-embedding-004` embeddings)
- **AI Orchestration & LLMOps:** **LangChain TypeScript** (`@langchain/core` Runnables + Zod Structured Outputs + `@langchain/google-genai` multi-provider chat factory) + native **LangSmith** tracing (`LANGCHAIN_TRACING_V2`, `LANGCHAIN_API_KEY`, `LANGCHAIN_PROJECT`)
- **Work Tracking Integration:** **Linear** GraphQL-compatible outbound sync payloads (`linear_issue_tracker`) emitted alongside Conduit, Channel Manager, Cleaning Plan, Smart Locks, and Knowledge Base
- **Local Infrastructure:** Optional `docker-compose.yml` for 1-command local PostgreSQL 16 + MongoDB 7
- **Testing:** Vitest deterministic regression suite covering all 14 Arbio situations (`S01–S14`), Truth-Reconciled MongoDB Vector RAG quarantine, Linear syncs, and all 6 cross-layer edge cases

## 2. Core Architecture Principle
**Deterministic Control Plane holds truth, state, policies, and workflows. Gemini perceives and speaks at the boundaries.**
- Every fact is compiled through a **4-level `pmsId` inheritance resolver** (`City → Property → Building → Unit`) and ranked by **Trust Tier** (`1: Telemetry/Live State → 2: Timestamped Emails/Jobs → 3: Structured Unit Spec → 4: Unstructured Knowledge Hints`).
- Contradictory or outdated `knowledge.json` entries (e.g., `kne-4ce8284acf81` Vodafone Station vs. `units.json` FRITZ!Box) are **quarantined automatically** before any LLM sees them, and emit a `KNOWLEDGE_DRIFT` cleanup task.
- All incidents/tickets run through **guarded state transitions**, **idempotent event ingestion**, **building-level topological correlation**, **dynamic constraint-driven re-planning**, **multi-step sagas with rollbacks**, and a **hard close-case invariant** (`allRequiredTicketsDone && fixVerified && guestNotifiedAfterFix && noPendingApprovals`).

## 3. Cross-Layer API Contract (For Teammates Building Layers 1 & 2)

| Endpoint | Consumer | Purpose |
| :--- | :--- | :--- |
| `GET /api/context/:reservationId` | Layer 1 & Layer 2 | Returns `CompiledGuestContext`: ranked Fact Ledger, quarantined KB conflicts, guest-safe active incidents, and `autoReplyPermit` (hard-blocks Layer 1 during safety/building/out-of-order cases). |
| `POST /api/events` | Layer 1, Layer 2, Webhooks | Idempotently ingests an `OpsEventInput`, correlates across `reservation/unit/building`, runs playbooks/re-planning, and returns updated Incident + Ticket diffs + Approvals + Outbound Sync Payloads. |
| `GET /api/snapshot` | Layer 2 & Layer 3 UI | Full current operational state (clock, incidents, tickets, approvals, conflicts, turnover locks, outbound sync payloads, KPI stats). |
| `GET /api/incidents/:id` | Layer 2 & Layer 3 UI | Detailed incident view including `internalSummary`, `guestSafeStatus`, `closeCheck.blockers`, audit log, and outbound sync payloads. |
| `POST /api/approvals/:id/decide` | Layer 2 & Layer 3 UI | Human approves or rejects (with `overrideReason`) a gated action; executes saga step or transitions cleanly to manual override without deadlocking. |
| `POST /api/incidents/:id/verify-fix` | Layer 2 & Layer 3 UI | Marks physical/operational fix verified (unlocks first half of Close Guard). |
| `POST /api/incidents/:id/notify-guest` | Layer 1 & Layer 2 UI | Records guest notification after fix verification (unlocks second half of Close Guard). |
| `POST /api/incidents/:id/close` | Layer 2 & Layer 3 UI | Runs Hard Close Invariant; returns `409 Conflict` with exact blockers if unsatisfied. |
| `POST /api/conflicts/:id/patch-kb` | Layer 2 & Layer 3 UI | Self-healing Knowledge Base: applies proposed patch to quarantined KB entry. |
| `POST /api/clock/advance` / `reset` | Layer 3 UI & Tests | Deterministic Time-Slider Replay across `situations.json` (respecting conditional `"If..."` branches based on live state!). |
| `POST /api/ai/draft-reply` | Layer 1 & Layer 2 | Gemini guest-safe multilingual reply (EN/DE/IT) strictly bounded by `CompiledGuestContext` + `guestSafeStatus` (never leaks internal owner/margin drama). |
| `GET /api/stream` | Layer 2 & Layer 3 UI | Server-Sent Events (SSE) live state push on every mutation or clock tick. |

## 4. Six Enforced Cross-Layer Edge Cases
1. **Building-Wide Auto-Reply Lock (`S04 + S02`):** Open `urgent`/`high` building incidents block Layer 1 from blindly promising "everything is ready" to other guests in the same building.
2. **Internal vs. Guest-Safe Projection Split (`S03`):** Internal owner disputes and review-threat flags never enter `guestSafeStatus` or `approvedGuestFacts`.
3. **Unit Turnover Lock (`S06`):** Same-day late checkout + early check-in + cleaning delay + safety repair share one `unit+date` timeline calculating `earliestReadyTime` and surfacing conflicts.
4. **Non-Deadlocking Human Override (`S01`):** Rejecting an approval transitions the ticket to `open` with `overrideReason` instead of deadlocking.
5. **False-Completion Guard (`S05`):** Suspiciously fast `housekeeping.finished` holds auto-ready notifications and reopens cleanly as `verification_failed` on guest cleanliness complaints.
6. **Idempotent Multi-Channel Deduplication (`S02`):** Repeated chat + night phone + follow-up texts correlate into one incident and escalate urgency instead of duplicating tickets.
