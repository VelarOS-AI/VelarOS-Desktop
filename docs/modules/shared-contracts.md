# Shared Contracts

## 模块范围

- 代码目录：`src/shared/**`
- 上游/下游：main、preload、renderer 都可依赖
- 相关测试：`src/test/shared/**`

## 职责

- 定义跨端 DTO、常量和纯工具。
- 提供统一错误、Result、logger 类型、平台/路径工具。
- 作为 main/preload/renderer 的公共契约层。
- IPC channel、request/response/event contract 和 renderer IPC contract 归 `@velaros/ipc` 管理。

## 不负责

- 不依赖 main、preload 或 renderer 实现。
- 不使用 Electron、Node-only 运行时能力，除非该文件明确只被 main 使用并有边界说明。
- 不承载业务编排。
- 不把 UI-only 状态和 runtime 状态混在同一类型里。

## 入口文件

- `constants/config.ts`
- `constants/modelCatalog.ts`
- `constants/toolRendering.ts`
- `types/**`
- `result.ts`
- `error.ts`
- `utils/**`

## 类型组织

- 按 feature 拆分到 `src/shared/types/*.ts`。
- `types/index.ts` 是兼容聚合出口，但新增代码优先从具体 feature 类型文件导入。
- 大型类型文件应继续拆分，当前重点是 `system.ts`。

## 主流程

```text
shared DTO / constants
  -> main IPC adapter / service
  -> rendererIpc.<domain>
  -> renderer hooks/state/components
```

## 扩展点

- 新增 IPC channel：改 `packages/ipc/src/channels.ts` 和 `packages/ipc/src/contracts.ts`。
- 新增 renderer IPC 方法：改 `packages/ipc/src/rendererIpcContract.ts` 和 renderer 的 `rendererIpc.<domain>` 对象表；preload 只暴露 `Window.electron`。
- 新增 stream event：改 `@velaros/ipc` event contract、main 发送、renderer 消费。
- 新增工具展示类型：改 `constants/toolRendering.ts` 和 renderer 展示。

## 测试锚点

- `src/test/shared/error.test.ts`
- `src/test/shared/extensions.test.ts`
- `src/test/shared/utils/**`
- `src/test/shared/constants/**`

## 常见风险

- `@velaros/core/types` 大桶导入让依赖和所有权不清。
- 把 renderer-only 字段放进跨 IPC payload。
- 修改 DTO 后忘记 preload 或 renderer hydration。

## 文档同步触发点

修改 IPC channel、DTO、stream event、配置常量、工具展示常量或 shared utils 行为时，同步本文档、[ipc.md](./ipc.md) 和相关模块文档。IPC 协议本身以 `@velaros/ipc` 为准。
