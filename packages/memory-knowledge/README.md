# @velaros/memory-knowledge

## Responsibility

`@velaros/memory-knowledge` owns long-term memory, workspace knowledge indexing, vector/text retrieval, storage adapters, memory/knowledge runtime construction, and agent-facing memory/knowledge tools.

## Public Imports

- `@velaros/memory-knowledge`
- `@velaros/memory-knowledge/cli`

## Boundary

This package must own memory and knowledge domain logic directly. It must not depend on `@velaros/agent-runtime`, Desktop IPC, renderer code, or app-specific prompt feature manifests. Hosts inject database, embedding, storage path, and system APIs.

## Example

```ts
import { createMemoryRuntime, memoryTools, knowledgeTools } from '@velaros/memory-knowledge'
```
