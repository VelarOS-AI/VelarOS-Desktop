# Batch concurrency

The batch runner executes a DAG of workspace tasks with bounded concurrency.

```ts
await workspace.runBatch({
  concurrency: 4,
  atomic: true,
  conflictDetection: true,
  tasks: [
    { id: "a", op: { kind: "read", input: { path: "src/a.ts" } } },
    { id: "b", op: { kind: "read", input: { path: "src/b.ts" } } },
    { id: "validate", dependsOn: ["a", "b"], op: { kind: "validate", input: { paths: ["src/a.ts", "src/b.ts"] } } },
  ],
})
```

## Resource metadata

For stronger conflict checks, declare resources:

```ts
{
  id: "edit-auth",
  resource: { mode: "write", paths: ["src/auth.ts"] },
  op: { kind: "prepare", input: prepareInput },
}
```

The runner avoids concurrent overlapping write/write and read/write operations when resources are declared or inferred.

## Atomic rollback

If `atomic: true`, applied transactions are rolled back in reverse order when a batch task fails.

## Recommended multi-file edit protocol

```text
batch read/search
batch resolve
batch prepare
review global diff
batch apply
batch validate
commit or rollback
```
