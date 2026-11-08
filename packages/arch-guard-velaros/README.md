# @velaros/arch-guard-velaros

VelarOS Desktop 内维护的架构检查工具，统一提供 CLI、检查引擎与全部规则。

## Responsibility

- `src/engine/`：配置加载、文件收集、检查执行、诊断报告、基线、自动修复，以及语言级 code-style 与重复代码规则；
- `bin/arch-guard.mjs`：Node CLI 入口，加载本包构建出的引擎；
- `src/paths.ts`、`src/policies.ts`：Desktop 的路径、别名、进程分层与规则选项；
- `src/checks/architecture`、`src/checks/code-style`、`src/project`：Desktop 架构与代码规则；
- `src/checks/generic`：读取本仓策略数据的导入、文档、i18n 与依赖版本检查。

## Public Imports

- `@velaros/arch-guard-velaros`：默认导出 `velarosPlugin`，具名导出 `defineConfig`、`defineCheck`、`definePlugin`、`runArchGuard` 与引擎合同；
- `@velaros/arch-guard-velaros/plugin`：编写检查所需的合同与源码分析工具；
- `@velaros/arch-guard-velaros/checks`：通用检查集合；
- `@velaros/arch-guard-velaros/checks/code-style`：语言级写法规则与选项工厂；
- `@velaros/arch-guard-velaros/checks/duplication`：跨文件重复检查；
- `@velaros/arch-guard-velaros/reporters`：文本、JSON、SARIF 与 GitHub 格式的报告器。

## Boundary

本包是 Desktop 的私有 workspace，由根目录以 `workspace:*` 引用。引擎、CLI 和规则随 Desktop 源码共同维护，运行时依赖 TypeScript 与 picomatch；工具在普通 Node 进程中执行。根目录 `arch-guard.config.mjs` 从本包加载配置工厂与 Desktop 插件，`check:architecture` 和全量测试在运行前先构建本包。

## 检查

| id                                                             | 守什么                                                                                                                    |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `velaros/ipc-strong-bindings`                                  | IPC 通道、契约、主进程接线与 renderer IPC 表互相覆盖；原始 `ipcMain` 只在 IPC 适配器里；preload 只暴露窄桥                |
| `velaros/source-layer-boundaries`                              | renderer IPC facade、组件层导入方向、应用源码纯转导出、`new Error`、主进程直接用 `node:fs` 的白名单、运行时 import 成环等 |
| `velaros/publishable-package-boundaries`                       | 本仓包的清单形状（要发布的包另须 npm 形状）、README 段落、导入走 exports、根依赖策略、生产构建不出 source map             |
| `velaros/object-assembly`                                      | Provider value 与大对象按职责分组，不平铺状态与动作                                                                       |
| `velaros/renderer-registries`                                  | 页面注册表单一来源                                                                                                        |
| `velaros/main-bundle-platform-packages`                        | 主进程对 `@velaros-ai/*` 只用静态导入，内联与外部 ESM 名单完整互斥                                                        |
| `velaros/model-runtime-composition`                            | 模型运行时只在 bootstrap 创建                                                                                             |
| `velaros/no-enum-dispatch-regression`                          | 空间差异查空间描述，不对 `WorkspaceSpaceKind` 写分支                                                                      |
| `velaros/renderer-styles`                                      | 样式集中到 styles、CSS Module 写法、`--ui-*` 已声明、样式主文件名不重复                                                   |
| `velaros/shared-core-single-source`                            | `src/shared` 只放登记过的产品私有契约，不复制 core 的实现                                                                 |
| `imports/layer-boundaries`                                     | shared、renderer、preload、main 四层互不越界                                                                              |
| `imports/forbidden-imports`                                    | 禁用包（含子路径）                                                                                                        |
| `docs/markdown-link-integrity`、`docs/markdown-path-lowercase` | `docs/` 里的链接都能解析、文件名小写                                                                                      |
| `i18n/locale-key-parity`                                       | 中英文文案键与参数一致                                                                                                    |
| `packages/dependency-version-consistency`                      | 根与本仓包对同一外部依赖声明一致的版本                                                                                    |
| `velaros/code-style/*` 与本包的 `code-style/*`                 | 写法规则；按本地规则的默认级别执行，根配置里放宽的两条只提示                                                              |
| `duplication/cross-file`                                       | 跨文件重复代码                                                                                                            |

## Usage

```ts
import velaros, { defineConfig } from '@velaros/arch-guard-velaros'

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

在 Desktop 根目录执行：

```sh
bun run scripts:run check:architecture
bun run scripts:run check:architecture:fix
bun run test
```

自动修复只处理能够保持值与求值顺序的语法形态。`??` 短路、条件字段是否存在、重复 getter/调用和显式数值转换属于行为合同，不为统一拼写合并。删除或收窄规则时同步更新反例测试，不把历史生成文本当成兼容要求。

引擎回归测试在 `tests/packages/arch-guard-velaros/engine/`，涵盖 CLI、自动修复、基线、报告器与规则。构建命令编译 TypeScript，并把 `src/project/*.mjs` 一并复制到 `dist/`。

## Temporary suppressions

紧贴规则确实不适用的代码写 `// @arch-guard:suspend <规则 ID> 理由：…`，标记只影响附近 36 行内的对应规则，理由至少 8 个字符。文件级标记为 `@arch-guard:suspend-file`，放在文件前 120 行并写明规则 ID 与原因。
