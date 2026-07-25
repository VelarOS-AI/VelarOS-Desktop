# @velaros/memory

## Responsibility

`@velaros/memory` owns long-term memory, workspace knowledge indexing, vector/text retrieval, storage adapters, memory/knowledge runtime construction, and agent-facing memory/knowledge tools.

## Public Imports

- `@velaros/memory`
- `@velaros/memory/cli`

## Boundary

This package must own memory and knowledge domain logic directly. It must not depend on `@velaros/agent-runtime`, Desktop IPC, renderer code, or app-specific prompt feature manifests. Hosts inject database, embedding, storage path, and system APIs.

The v2 authority implementation also owns legacy Evidence replay and parity verification. The
legacy database is opened read-only; authority cutover and legacy-table deletion are intentionally
not exposed as package operations. A host may consider cutover only after an exact parity report,
a matching true-device receipt, and an explicit user signoff bind to the same verification digest.

## Example

```ts
import { createMemoryRuntime, memoryTools, knowledgeTools } from '@velaros/memory'
```
