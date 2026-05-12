# Usage Guide

## Create a workspace

```ts
import { createWorkspace } from "@velaros/workspace"

const workspace = await createWorkspace({ root: process.cwd() })
```

## Read a file

```ts
const result = await workspace.read({
  path: "src/index.ts",
  range: { startLine: 1, endLine: 80 },
})

console.log(result.snapshot.revision)
console.log(result.content)
```

## Search

```ts
const result = await workspace.search({
  query: "refreshToken",
  maxResults: 20,
})
```

## Resolve a target

Exact snippet:

```ts
const target = await workspace.resolveTarget({
  path: "src/auth.ts",
  target: { exactSnippet: "function refreshToken" },
  expectedMatches: 1,
})
```

Symbol target using the generic code adapter:

```ts
const target = await workspace.resolveTarget({
  path: "src/auth.ts",
  target: {
    symbol: { kind: "function", name: "refreshToken" },
  },
})
```

## Prepare an edit

```ts
if (target.status === "resolved") {
  const tx = await workspace.prepareEdit({
    operations: [
      {
        targetId: target.target.targetId,
        operation: {
          type: "replace_text",
          oldText: "return false",
          newText: "return true",
        },
      },
    ],
  })

  console.log(tx.diff)
}
```

## Apply and validate

```ts
await workspace.applyEdit({ transactionId: tx.transactionId })

const validation = await workspace.validate({
  transactionId: tx.transactionId,
  postconditions: [
    { type: "must_contain", value: "return true" },
  ],
})

if (!validation.ok) {
  await workspace.rollback({ transactionId: tx.transactionId })
}
```

## JSON patch

```ts
const tx = await workspace.prepareEdit({
  operations: [
    {
      operation: {
        type: "json_patch",
        patches: [
          { op: "replace", path: "/version", value: "0.2.0" },
        ],
      },
    },
  ],
})
```
