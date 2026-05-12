# Core Specification

`@velaros/workspace` is the workspace kernel inside Velaros Agent OS. It owns workspace facts, snapshots, target resolution, edit transactions, validation, rollback, batch execution and plugin runtime.

It does **not** own model calls, global memory, UI approvals, context ranking, sandbox implementation or language intelligence. Those are connected by providers and plugins.

## Invariants

1. The file system snapshot is the source of truth.
2. Reads and writes are separate.
3. Targets are versioned with `baseRevision`.
4. Edits are prepared before they are applied.
5. Transactions are reversible.
6. Batch writes are protected by locks.
7. Plugins must return prepared patches; they must not mutate files directly.
8. Agents should use workflow tools, not raw overwrite operations.

## Stable objects

- `FileSnapshot`
- `ResolvedTarget`
- `EvidencePack`
- `PreparedPatch`
- `PreparedTransaction`
- `ValidationResult`
- `BatchResult`
- `WorkspaceError`

## Stable workflow

```text
read/search -> resolveTarget -> buildEvidencePack -> prepareEdit -> applyEdit -> validate -> rollback/continue
```
