# @velaros/arch-guard-velaros

VelarOS Desktop 的项目级 arch-guard 插件。

## Responsibility

本包向 `@velaros-ai/arch-guard` 注入 Desktop 的项目坐标、策略数据与项目检查：

- 路径、别名、进程分层、barrel 与禁用导入（`src/paths.ts`、`src/policies.ts`）；
- Desktop 专属的架构检查（`src/checks/architecture`）、项目检查（`src/project`，经 `src/project-checks.ts` 包成 check）与 code-style 检查（`src/checks/code-style`）；
- 读取本仓策略数据的导入、文档、i18n 与依赖版本检查（`src/checks/generic`）。

通用引擎与跨项目复用的规则归 `@velaros-ai/arch-guard`；Desktop 的产品规则只在本包维护。

## Public Imports

- `@velaros/arch-guard-velaros`：默认导出 `velarosPlugin`；
- `@velaros/arch-guard-velaros/paths`；
- `@velaros/arch-guard-velaros/policies`。

## Boundary

本包只依赖 `@velaros-ai/arch-guard` 与构建期 TypeScript，不依赖 Electron、renderer 或应用运行时代码。它由仓库根目录的 `arch-guard.config.mjs` 在普通 Node 进程中加载，`check:architecture` 每次运行前先构建本包。

## 检查

| id                                                             | 守什么                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `velaros/ipc-strong-bindings`                                  | IPC 通道、契约、主进程接线与 renderer IPC 表互相覆盖；原始 `ipcMain` 只在 IPC 适配器里；preload 只暴露窄桥                 |
| `velaros/source-layer-boundaries`                              | renderer IPC facade、组件层导入方向、非 index 纯转导出、`new Error`、主进程直接用 `node:fs` 的白名单、运行时 import 成环等 |
| `velaros/publishable-package-boundaries`                       | 本仓包的清单形状、README 段落、导入走 exports、根依赖策略、生产构建不出 source map                                         |
| `velaros/object-assembly`                                      | Provider value 与大对象按职责分组，不平铺状态与动作                                                                        |
| `velaros/renderer-registries`                                  | 页面注册表单一来源                                                                                                         |
| `velaros/main-bundle-platform-packages`                        | 主进程对 `@velaros-ai/*` 只用静态导入，内联与外部 ESM 名单完整互斥                                                         |
| `velaros/model-runtime-composition`                            | 模型运行时只在 bootstrap 创建                                                                                              |
| `velaros/no-enum-dispatch-regression`                          | 空间差异查空间描述，不对 `WorkspaceSpaceKind` 写分支                                                                       |
| `velaros/renderer-styles`                                      | CSS Module 写法、`--ui-*` 已声明、样式主文件名不重复                                                                       |
| `velaros/shared-core-single-source`                            | `src/shared` 只放登记过的产品私有契约，不复制 core 的实现                                                                  |
| `imports/layer-boundaries`                                     | shared、renderer、preload、main 四层互不越界                                                                               |
| `imports/require-barrel-imports`、`imports/forbidden-imports`  | i18n 只经公开入口导入；禁用包（含子路径）                                                                                  |
| `docs/markdown-link-integrity`、`docs/markdown-path-lowercase` | `docs/` 里的链接都能解析、文件名小写                                                                                       |
| `i18n/locale-key-parity`                                       | 中英文文案键与参数一致                                                                                                     |
| `packages/dependency-version-consistency`                      | 根与本仓包对同一外部依赖声明一致的版本                                                                                     |
| `velaros/code-style/*` 与公开包的 `code-style/*`               | 写法规则；默认降一级，根配置钉回 error 的才拦                                                                              |
| `duplication/cross-file`                                       | 跨文件重复代码                                                                                                             |

## Usage

```ts
import { defineConfig } from '@velaros-ai/arch-guard'
import velaros from '@velaros/arch-guard-velaros'

export default defineConfig({
  plugins: [velaros()],
})
```

单个报告区段可以按规则收窄：

```ts
export default defineConfig({
  plugins: [velaros()],
  rules: {
    'velaros/source-layer-boundaries': {
      suppressSections: ['Renderer IPC facade'],
    },
  },
})
```

构建命令编译 TypeScript，并把 `src/project/*.mjs` 一并复制到发布目录。
