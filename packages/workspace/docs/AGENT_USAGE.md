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

Use `createAgentTools(workspace)` for an agent-safe tool surface. It exposes:

```text
velaros_workspace_status
velaros_workspace_read
velaros_workspace_list_files
velaros_workspace_search
velaros_workspace_symbols
velaros_workspace_resolve_target
velaros_workspace_build_evidence
velaros_workspace_prepare_edit
velaros_workspace_amend_edit
velaros_workspace_commit_edit
velaros_workspace_apply_edit
velaros_workspace_validate
velaros_workspace_rollback
velaros_workspace_diff
velaros_workspace_run_batch
```

Do not expose raw `write_file`, `replace_lines` or `overwrite_file` as default model tools.

For `velaros_workspace_prepare_edit`, each item should contain `operation`.
Use `targetId` when you already resolved a target. Otherwise put the relative
path inside `operation.path`, not beside `operation`:

```json
{
  "operations": [
    {
      "operation": {
        "type": "replace_text",
        "path": "src/auth.ts",
        "oldText": "return false",
        "newText": "return true"
      }
    }
  ]
}
```

Use `velaros_workspace_amend_edit` to repair a prepared transaction, and
`velaros_workspace_commit_edit` when a caller wants the same runner to prepare,
validate and apply a bounded edit in one call.

## Concurrent file edits

`snapshot.revision` is the authoritative change id for a file snapshot. It is derived from the path, content hash, mtime and size. Agents should pass recent revisions into edit preparation when available, and treat `BASE_REVISION_MISMATCH` as a hard signal to re-read the affected file before preparing a new transaction.

The kernel owns same-file write coordination. `apply_edit` requests a per-file lock; overlapping writes are queued and resumed by the kernel instead of being handed to another worker or session to resolve. If a queued transaction reaches the front and the file revision no longer matches the patch base revision, the kernel will try to replay safe operations against the latest snapshot. If replay cannot be proven safe, the apply fails with `BASE_REVISION_MISMATCH` and the agent that owns the edit must re-read and retry.

Queue-friendly operations are useful only when the agent knows another project thread, session thread or team worker may be editing the same file at the same time. In ordinary single-agent editing, choose the operation that most directly expresses the task.

Prefer these operations for known same-file concurrency when they fit the edit:

- `replace_text` or `delete_text` with unique `oldText`
- symbol operations such as `replace_symbol`, `insert_before_symbol` and `insert_after_symbol`
- `insert_text_at_anchor` with unique `anchorText`
- `add_import` / `remove_import`
- `append_text` / `prepend_text` for naturally appended or prepended text

Do not use `append_text` or `prepend_text` to fake structured code insertion, and do not prefer line/range based edits in a known same-file concurrency case when a unique text, symbol or import anchor is available.
