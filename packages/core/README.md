# @velaros/core

## Responsibility

`@velaros/core` is the VelarOS system contract package. It owns shared types, stable constants, errors, result helpers, logging contracts, memory metadata/template contracts, tool/prompt feature manifests that are pure data, and pure utilities that are safe for every VelarOS package to import.

## Public Imports

- `@velaros/core`
- `@velaros/core/cli`
- `@velaros/core/types`
- `@velaros/core/constants/*`
- `@velaros/core/extensions`
- `@velaros/core/typeGuards`
- `@velaros/core/utils/*`
- `@velaros/core/logger`
- `@velaros/core/assert`
- `@velaros/core/error`
- `@velaros/core/result`
- `@velaros/core/chat-stream`
- `@velaros/core/tool-contract`
- `@velaros/core/memory/*`

## Boundary

This package must stay host-agnostic. It must not contain Desktop IPC, Electron APIs, renderer components, app assets, concrete tool registrations, package orchestration, or module-specific implementation state. Cross-package product contracts such as `constants/promptFeatures`, `constants/toolCategories`, `constants/toolMetadataCatalog`, and `constants/workspaceToolNames` live here because runtime, main, renderer compatibility shims, and tests all need the same source of truth. If a value is only needed by one module, keep it in that module or in `src/main` composition.

## Example

```ts
import { assertPresent } from '@velaros/core/assert'
import { AppError } from '@velaros/core/error'
import type { ToolDescriptor } from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'
```

`TimerScope` is the shared lifecycle timer primitive. Runtime code should schedule timeouts,
intervals, animation frames, debounce callbacks, sleeps, and async timeouts through a scope so
callers can cancel or dispose related work together.

`TypeGuards` 命名空间与全局 **`isPresent` / `isNull` / …`** 同源；业务代码宜直写全局函数。入口加载 `@velaros/core/extensions` 后上述函数挂到 `globalThis`；缺席值归一到 JSON/IPC 边界的 `null` 用 **`toNullable`**，普通可选字段用 **`toOptional`** 表达 `value ?? undefined`。**`TypeGuards` 本体**请 **`import { TypeGuards } from '@velaros/core/typeGuards'`**；亦可 `import { isPresent, … } from '@velaros/core/typeGuards'`。
