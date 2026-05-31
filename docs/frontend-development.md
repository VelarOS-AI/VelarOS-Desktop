# 前端开发规范（速查）

> **范围**：`src/renderer/**`、`packages/ui-foundation/**`、`packages/ui-velar/**`，以及 renderer 对 `src/shared/**` 的消费方式。  
> **硬性细则**：[renderer-rules.md](./renderer-rules.md)。**模块地图**：[modules/renderer.md](./modules/renderer.md)。

## 必读顺序

1. [rules.md](./rules.md) — 全仓库硬规则
2. [renderer-rules.md](./renderer-rules.md) — 组件 / hooks / 样式 / 分层 / 组件库
3. [harness/readme.md](./harness/readme.md) — 在 AI 辅助下修改时的流程与验证约定

改聊天持久化、hydration 或 workspace payload 时另读 [chat-session-persistence.md](./chat-session-persistence.md)。

## 常用命令

| 命令                                | 说明                                                                                                                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run dev`                       | 安全默认：esbuild 快速构建 main/preload，启动 renderer Vite dev server 与 Electron；main 改动只重建，手动输入 `r` 后重启                                                                                      |
| `bun run scripts:run dev:auto`                  | 普通本地开发：main/preload 变更后自动重建并重启 Electron                                                                                                                                                      |
| `bun run scripts:run dev:sourcemap`             | 调试 main/preload sourcemap                                                                                                                                                                                   |
| `bun run scripts:run dev:bind-data-component`   | 低频调试 DOM 与组件来源：开启 `data-component="..."` 插桩                                                                                                                                                     |
| `bun run scripts:run dev:vite-main`             | 兼容回退：使用原始 Electron Vite main/preload 构建链路                                                                                                                                                        |
| `bun run scripts:run dev:main-build`            | 只跑 fast main/preload 构建，用于测速或验证产物                                                                                                                                                               |
| `bun run scripts:run dev:smoke`                 | 启动 Electron dev smoke，检查 dev app 能否加载                                                                                                                                                                |
| `bun run scripts:run component-library:browser` | 仅拉起组件库用的 renderer dev server（默认 `http://127.0.0.1:5201/#/component-library`），不启动 Electron 主窗口                                                                                              |
| `bun run scripts:run typecheck:web`             | Renderer + ui-foundation + ui-velar + 相关 shared（`tsconfig.web.json`）                                                                                                                                      |
| `bun test src/test/renderer`        | Renderer 单测                                                                                                                                                                                                 |
| `bun run scripts:run check:architecture`        | 导入边界、IPC、业务组件 catalog、settings/component-library 约束、**样式主文件名唯一**、`--ui-*` / `--workbench-*` 作用域、docs harness 等（走 `@velaros/arch-guard` 引擎，配置在根 `arch-guard.config.mjs`） |

全量 `bun run check` / `bun test` 在提交前按需执行（含 main 与其它包）。

## TypeScript 与导入

- 路径别名见 `tsconfig.web.json`（与 `electron.vite.config.ts` renderer、`scripts/devComponentLibraryBrowser.mjs` 对齐）：`@components/*`、`@utils/*`、`@hooks/*`、**`@features/*`、 `@pages/*`、 `@styles/*`**、`@/*`、`@shared/*`、`@velaros/ui-foundation`、`@velaros/ui-velar`。短前缀与 `@/…` 等价（例如 `@features/chat` 与 `@/features/chat`）。
- **不要**在 `paths` 里新增「单文件一条」的别名；统一用目录别名指向真实文件。
- Renderer **不得**依赖 `src/main/**`；与主进程通信只走 preload 暴露的 API。

## 目录与分层

- [renderer-rules.md](./renderer-rules.md) 中的目录结构是 **团队约定**（pages → features → business → ui、按职责分子目录等），便于阅读与复用。
- `check:architecture` **不**强制「utils/styles/feature 必须放在某层子目录」或「某根目录禁止放实现文件」；但脚本仍会 enforced：**导入边界**、**preload 使用边界**、**样式树内同名 CSS Module 主文件名冲突**、**token 域**、**业务组件 catalog / 组件库 fixture 规则** 等。以脚本与 `renderer-rules` 已写明的内容为准。

## 聊天状态与持久化（摘要）

- 会话正文与渲染状态的 **权威存储** 为主进程写入的 **`{sessionWorkspaceDir}/chat-state-v1.json`**（见 `src/main/storage/chat/StateStore.ts`）。
- Renderer 侧 `createInitialState()` **只同步返回占位状态**；真实会话列表由 `loadAllSessionsFromDisk()` 等异步路径注入（见 `useChatDiskHydrate` 与 `chatSessionPersistence.ts`）。
- **不再**使用浏览器 `localStorage` / `sessionStorage` 保存整份会话列表；仅有少量全局 UI 提示类 key 可能仍用 `localStorage`。
- 大 payload（工具结果摘要、需回放的用户 `serialized` 等）走 workspace 下的 `.velaros-chat-payloads.json` 等机制，详见 [chat-session-persistence.md](./chat-session-persistence.md)。

## 组件库

- Dev 路由：`#/component-library`。
- **Fixture-only**：不接真实 IPC、不改真实用户数据；约束见 `renderer-rules` 与 `check:architecture`。
- 无 preload 的浏览器预览只挂组件库所需 provider，不加载完整 App runtime。

## 开发调试（CSS / DOM）

- 开发模式下 CSS Modules 使用可读类名（`文件名__局部类名`），生产构建仍带 hash。
- dev 启动性能优化的指标与实现说明见 [dev-startup-performance.md](./dev-startup-performance.md)。
- 普通 `bun run dev` 使用 fast dev launcher：main/preload 只打包仓库源码、第三方包保持外置，避免启动前走完整 Rollup dev build；运行中修改 main/preload、`src/shared` 或被 main 使用的 `packages/*/src` 会自动重建但不杀掉当前 Electron，终端输入 `r` 回车后再重启生效。需要自动重启时用 `VELAROS_DEV_AUTO_RESTART_MAIN=1 bun run dev` 或 `bun run dev -- --auto-restart-main`；需要回到原始 Electron Vite 主进程构建时使用 `VELAROS_DEV_USE_VITE_MAIN=1 bun run dev` 或 `bun run dev -- --vite-main`。
- 普通 `bun run dev` 默认不生成 main/preload sourcemap，避免每次启动写出巨大的 `out/main/*.map`；需要调试主进程源码映射时使用 `VELAROS_DEV_SOURCEMAP=1 bun run dev`。
- 需要在 Elements 面板对照源码时，可用 `VELAROS_DEV_BIND_DATA_COMPONENT=1 bun run dev` 为组件根节点生成 `data-component="..."`；默认关闭该 Babel 插桩以加快普通 dev 启动和 HMR。
- `src/renderer/src/styles/` **下全域不得出现同名** `*.module.css` / `*.module.scss` **主文件名**（与目录深度无关），由 architecture 脚本校验。

## 页面与 Shell（与 `engineering.md` 对齐）

- 路由页（`pages/**`）只做 **装配**：组合 feature surface、hooks 返回的 view model，不写长链路业务编排。
- 壳层、页面骨架、滚动区优先用布局原语（如 `AppShell`、`Stack`、`ScrollArea` 等，见 `ui-foundation` / `ui-velar`）；避免在 page / shell 里用大量原生 `div` / `span` / `button` **堆结构**；语义无匹配或原语无法覆盖时再退回原生标签。
- 标题与说明性正文优先用 `Title`、`Paragraph` 等展示原语，而不是裸 `h1`/`p` 另写一套局部字号与颜色。
- **Barrel 导入**：已有 `index.ts` 的模块，页面优先从 **`@/features/<feature>`**、`@components/shell`、`@components/business` 等 **目录出口** 取符号，避免 `features/.../hooks/...` 深路径（feature 尚未导出时除外）。当前 **`@/features/chat`**、**`@/features/workbench`**、**`@/features/devWorkbench`** 均已提供页面级出口。

## 文档同步

变更前端分层、持久化可见行为、组件库策略或视觉域时：更新 [modules/renderer.md](./modules/renderer.md)，规则变化时更新 [renderer-rules.md](./renderer-rules.md)，并遵守 [harness/documentation-sync.md](./harness/documentation-sync.md)。
