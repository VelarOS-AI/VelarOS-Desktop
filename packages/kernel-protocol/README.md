# @velaros/kernel-protocol

## Responsibility

`@velaros/kernel-protocol` is the single source of truth for the **shape** of the VelarOS kernel
contract. It owns nothing but versioned wire types, their strict `zod` schemas, and the protocol
constants — zero runtime logic, zero implementation. Everything here is data that both sides of a
kernel boundary must agree on:

- **Protocol version & capability negotiation** — `KernelProtocolVersion` and the handshake shape
  `{ protocolVersion, kernelVersion, capabilities }`. The handshake's `protocolVersion` is validated
  as `z.number().int().positive()` (**not** `z.literal`) so an off-version peer's handshake still
  *parses* and its advertised version can be read; the accept/reject decision (sliding window N±1
  with upgrade guidance) is logic and lives in the runtime layer (`negotiateKernelProtocol`,
  `@velaros/agent-runtime`), not here. The `z.literal(KernelProtocolVersion)` pin stays only on the
  post-negotiation payload frames (see stamp rule below).
- **Contract lease** — the `contractId` / `catalogRevision` semantics, the symmetric tool-call /
  tool-result envelopes (both directions carry `contractId` + `catalogRevision`), the calibrated
  renewal constants (10 min / 6 turns), the two discovery tool names (`velaros_tool_catalog` /
  `velaros_tool_schema`), and the revision-mismatch lease-denied response. That response is
  discriminated by `status: 'lease-denied'` — a **distinct literal** from the result envelope's
  permission `status: 'denied'`, so consumers tell the two deniers apart by the discriminant field
  rather than a structural `'reason' in outcome` sniff. `ContractLease` on the wire carries only the
  cross-boundary essentials `{ contractId, catalogRevision, needsRefresh, expiresInMs }` (issuer-
  computed relative TTL; the peer cannot compare the issuer's absolute clock); the renewal bookkeeping
  (`renewedAt` / `turnsSinceRefresh`) stays in the issuer's internal form.
- **Execution-layer verbs** (kernel-contract §3) — request/response type pairs for `resolveCatalog`,
  `describeToolSchema`, `executeTool`, `bindWorkspace`, `runTurn`. `resolveCatalog`'s response **is**
  `ToolCatalogSnapshot` (the stamped, independently-cached catalog frame) — there is no separate
  `{ tools, catalogRevision }` RPC-response type (one thing, one name).
- **Session tree entry typology** (kernel-contract §6) — the `SessionEntry` discriminated union
  (`session-info` / `message` / `compaction` / `custom` / `custom-message` / `model-change` /
  `branch-summary`), every entry carrying a `parentId` tree pointer. The entry type set is
  **append-only, not modify-open**: new governance products are added as new entry types; published
  types keep their fields frozen within a major.
- **Session-layer verbs & events** — the six mutating verbs (`admit` / `wake` / `steer` / `answer` /
  `approve` / `cancel`) plus the `runtimeStatus` read verb, all aligned to the real controller shape:
  `admit` carries `delivery` / `metadata` (+ reserved optional `parts`), `steer` carries `role`,
  `approve` carries an opaque `approvalPayload` (the hooks cardResults channel). Events flow through
  the `subscribe` envelope `{ sessionId, sequence, event }`.
- **Schema snapshot** — every schema is serialized to `dist/schema-snapshot.json` at build time and
  locked against `tools/agent-lab/baselines/kernel-protocol-schema-snapshot.json` by `check:schemas`
  (regenerate with `SCHEMA_BASELINE_UPDATE=1` and explain the diff in the commit).

### `protocolVersion` stamp rule

A frame carries the `z.literal(KernelProtocolVersion)` stamp **iff it flows independently across the
transport** — envelopes, catalog snapshots and the lease-denied response are cached/forwarded on their
own, so each must self-declare its version. **RPC paired forms do not stamp**: request/response pairs
(`admit` receipt, `cancel` result, `runtimeStatus` response, `describeToolSchema` response, …) travel
inside a connection whose version was already settled at handshake, so re-stamping every reply is noise.

This package is the *shape*; [`docs/kernel-contract.md`](../../docs/kernel-contract.md) is the
*verdict*. The two are mirrors: the doc adjudicates what belongs in the kernel; this package encodes
the resulting wire forms. When they disagree, the doc wins and this package follows.

## Public Imports

- `@velaros/kernel-protocol`
- `@velaros/kernel-protocol/handshake`
- `@velaros/kernel-protocol/message`
- `@velaros/kernel-protocol/lease`
- `@velaros/kernel-protocol/execution`
- `@velaros/kernel-protocol/session`
- `@velaros/kernel-protocol/schema-snapshot`

```ts
import { KernelProtocolVersion, KernelHandshakeSchema } from '@velaros/kernel-protocol/handshake'
import { VelarToolCallEnvelopeSchema, LeaseRenewalWindowMs } from '@velaros/kernel-protocol/lease'
import type { SessionEntry } from '@velaros/kernel-protocol/session'
```

## Boundary

- **One concept only.** This package carries the *protocol shape*. It must not contain any
  implementation — no ToolExecutor, no SessionStore, no transport, no host wiring. Consumer
  migration is a later batch; nothing depends on this package yet.
- **Clean dependencies.** The only runtime dependency is `zod`. It does **not** import
  `@velaros/core` or any sibling — the envelope shapes are **re-declared** from the tested
  `WebConversationProtocol` form rather than imported, so the protocol package stays liftable to its
  own repo. (The ambient `Nullable<T>` alias is a compile-time global, not a runtime import.)
- **Strict, not forgiving.** Every schema is a `zod` **strict** object (`z.strictObject`, unknown
  keys rejected). This is deliberate and opposite to `ForgivingSchema`: forgiving parsing is the
  tolerance we grant at the **model-input boundary** (clamp, don't reject; infer defaults); a
  **versioned contract** is the opposite discipline — an exact, breaking-on-drift agreement. Two
  different jobs, two different rules.
- **Files organized by domain, not by syntactic form** (kernel-contract §12.7): `handshake.ts` /
  `message.ts` / `lease.ts` / `execution.ts` / `session.ts` are single-topic domain files;
  `schema-snapshot.ts` is the wire-schema registry. There is no `types.ts` junk drawer.
- **Absence is `Nullable`** (kernel-contract §12.6): a meaningful missing value (e.g. an entry's
  `parentId` at the root) is `.nullable()`; an optional wire field that may simply be omitted uses an
  optional property.
- **Same-major is add-only.** Consumers pin the built `dist` artifact (never a `src` deep path).
  Within a major, wire shapes only grow: new optional fields, new entry types. Any field rename or
  removal is a major bump. `schema-snapshot.json` is the machine-diffable evidence of that promise.
