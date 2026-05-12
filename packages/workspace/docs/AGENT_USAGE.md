# Agent Usage

Agents should use a safe workspace loop:

```text
1. Search/read broadly.
2. Resolve a precise target.
3. Build a compact evidence pack.
4. Produce an edit intent.
5. Prepare a transaction and review the diff.
6. Apply the transaction.
7. Validate the result.
8. Roll back or repair if needed.
```

Use `createAgentTools(workspace)` for an agent-safe tool surface.

The exposed tools include status, read, search, resolve target, build evidence, prepare edit, apply edit, validate, rollback and batch.

Do not expose raw `write_file`, `replace_lines` or `overwrite_file` as default model tools.
