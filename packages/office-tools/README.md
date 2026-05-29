# @velaros/office-tools

## Responsibility

`@velaros/office-tools` owns agent-facing office output tools: Word, PowerPoint, Excel, LaTeX/PDF creation, PDF conversion, PDF editing, and document preview helpers.

## Public Imports

- `@velaros/office-tools`
- `@velaros/office-tools/cli`

## Boundary

This package must not own workspace authorization, Desktop IPC, renderer UI, or agent runtime execution. It receives workspace/system behavior through its tool context and returns file outputs for the host to present.

## Example

```ts
import { createWordDocument, createPresentation } from '@velaros/office-tools'
```
