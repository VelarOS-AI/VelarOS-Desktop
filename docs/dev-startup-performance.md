# Dev 启动性能优化说明

## 老板版一句话

这次优化把 Electron dev 启动前最慢的 main/preload 构建，从 Rollup/Vite 的全量 SSR dev 打包改成了 esbuild fast path，并把第三方依赖外置到运行时加载。启动前构建耗时从 **8.71s** 降到本机实测约 **50-110ms**，核心构建阶段提速约 **98%-99%**。

## 优化前的问题

`bun run dev` 之前直接执行 `electron-vite dev`。它会在启动 Electron 前先构建 main/preload，其中 main 进程走 Vite SSR build 和 Rollup 打包：

```text
vite v7.3.2 building ssr environment for development...
✓ 791 modules transformed.
out/main/index.js 15,130.45 kB │ map: 23,071.44 kB
✓ built in 8.71s
```

这段慢的原因不是 renderer HMR，而是 dev 启动前每次都在做一次偏生产式的主进程 bundle：

- 需要解析和转换约 791 个模块。
- dev 默认写出 23MB 级别 sourcemap，额外增加 IO。
- 大型数据依赖被卷进 main bundle，例如 tokenizer 表。
- Rollup 会做比较重的模块图分析和 tree-shaking，这对 dev 冷启动不划算。

## 指标对比

以下数据来自本仓库本机实测，用于描述量级；不同机器会有波动。

| 阶段                                   | main 构建耗时 |    main 产物 |    sourcemap | 说明                                       |
| -------------------------------------- | ------------: | -----------: | -----------: | ------------------------------------------ |
| 优化前 `electron-vite dev`             |         8.71s | 15,130.45 kB | 23,071.44 kB | 原始慢路径，791 modules transformed        |
| 关闭 dev sourcemap 后                  |         5.48s | 15,130.39 kB |           无 | 少写 23MB map，启动快一截                  |
| 外置 tokenizer + dev 禁用 tree-shaking |         3.66s | 12,941.84 kB |           无 | 仍走 Vite/Rollup，但减少分析和 bundle 内容 |
| 当前 fast launcher                     |   约 50-110ms |    约 2.6 MB |       默认无 | esbuild 打包仓库源码，第三方依赖 external  |

真实命令验证：

```bash
bun run scripts:run dev:main-build
# electron main/preload built with esbuild in 50-110ms

node scripts/dev/devElectronSmoke.mjs
# Electron renderer loaded: http://localhost:520x/...
# Electron dev smoke passed
```

## 做了什么

### 1. 新增 fast dev launcher

默认 `bun run dev` 已切到：

```bash
node scripts/dev/devFast.mjs
```

它做三件事：

1. 用 esbuild 构建 `apps/desktop/src/main/index.ts` 和 `apps/desktop/src/preload/index.ts`。
2. 启动 renderer Vite dev server，保留原来的 Vite HMR。
3. 启动 Electron，并注入 `ELECTRON_RENDERER_URL`。

这样 renderer 开发体验不变，但 main/preload 不再先走完整 Rollup dev build。

### 2. 第三方依赖运行时外置

fast path 只打包仓库源码，第三方包保持 external：

```text
仓库源码：bundle 到 out/main/index.js
node_modules：Electron 运行时按需 require/import
```

收益：

- main bundle 从 15MB 级别降到约 2.6MB。
- 不再在 dev 启动时解析大型第三方包。
- tokenizer、AI SDK、Office 相关包等不再拖慢启动前构建。

这个改动顺手暴露并修复了一个隐性依赖问题：`@velaros-ai/project` 实际运行需要 `diff`，现在已补到依赖声明。

### 3. dev 默认关闭 main/preload sourcemap

普通 dev 启动不再写 `out/main/*.map`：

```bash
bun run dev
```

需要调试 main/preload sourcemap 时再显式开启：

```bash
bun run scripts:run dev:sourcemap
```

收益是少掉 23MB 级别 sourcemap 写入和关联处理。

### 4. 组件 DOM 标记改成按需

之前开发模式默认跑 Babel 插桩，给组件根节点补 `data-component="..."`。这对调试 DOM 很有用，但对日常启动和 HMR 是额外成本。

现在普通 dev 默认关闭，需要时再开：

```bash
bun run scripts:run dev:bind-data-component
```

### 5. 主进程运行期改动更安全

考虑到“聊天页让模型改自身代码”的场景，默认 `bun run dev` 不会在 main/preload 变更后自动杀掉当前 Electron。

现在行为是：

- renderer 改动：Vite HMR 即时生效。
- main/preload/`apps/desktop/src/shared`/main 使用的 `packages/*/src` 改动：自动重建 fast bundle，但不自动重启 Electron。
- 终端输入 `r` 回车后，才重启 Electron 并让 main/preload 变更生效。

需要传统自动重启体验时：

```bash
bun run scripts:run dev:auto
```

### 6. 窗口出现后的开屏等待压缩

窗口出现后的等待主要来自 renderer 启动序列，而不是 main/preload 构建。原先启动 intro 至少经历：

```text
2600ms minimum intro + 1180ms ready hold + 720ms reveal = 4500ms
```

现在 dev 模式压缩为：

```text
300ms minimum intro + 80ms ready hold + 320ms reveal = 700ms
```

并且主应用 runtime 在 `ready` 阶段就挂载到 intro 遮罩后面，不再等到 reveal 阶段才开始挂载。这样用户看到的开屏动画仍然存在，但真实 App 初始化能提前并行发生。

后续 renderer 优化继续围绕窗口出现后的首屏链路：`AppRuntime`、默认聊天页和顶栏控件都按模块图拆分，避免 Light/Workbench 页面、debug 面板和会话重面板在首屏静态进入。默认聊天路由会在 App shell 挂载后预热 `ChatPage` 和 `ChatConversationPane`，让页面模块、会话面板模块和聊天磁盘恢复并行，而不是等恢复完成后才开始加载对话 UI。

### 7. 历史聊天内容先落屏

历史消息首屏采用 active-first hydrate：renderer 先通过 `chat:load-startup-session-state`
读取最近会话的 active timeline 最新窗口，立即恢复当前聊天内容；随后再通过
`chat:load-all-session-states` 后台补齐全部 session、分支和 head snapshot 状态。`isDiskSessionHydrated`
仍然等后台补齐完成后才变为 true，避免半量 session 触发持久化、workspace sync 或自动记忆副作用。
当前处理方式：

- `App` 在聊天路由提前 `import('./pages/ChatPage')` 并调用 `scheduleChatConversationPanePreload()`。
- `ChatStateStore.loadStartupSessionState()` 只读取 manifest 并加载最近会话的 active timeline 最新窗口；`loadAllSessions()` 保留为后台全量补齐路径。
- `useChatDiskHydrateEffect()` 先提交 active session，让之前聊天内容先落屏，再后台 merge 全量 session；如果用户在补齐期间产生新状态，后台磁盘快照不会覆盖较新的内存会话。
- `ChatSessionPaneSurface` 不再让 composer 模块和历史 transcript 同帧竞争；非 landing 且已有历史消息时，composer 延后到内容首帧之后挂载。
- `MessageContentBlock` 对历史文本先渲染轻量 `pre-wrap` 文本 fallback，再在首帧之后异步升级完整 Markdown / Streamdown 渲染器。
- 工具详情、plan dock、worker thread、浏览器布局专用面板保持 lazy，避免普通历史聊天首屏静态拉入。
- 顶栏 session 分支控制只在首屏保留轻量按钮；分支树、timeline、popover 面板和 `useChatBranchControlViewModel` 等到用户第一次打开分支控制后再加载。

`bun run scripts:run dev:startup-profile` 会输出两类数据：外部 CDP 轮询 milestone，以及 renderer 内部 `velaros:*` user timing mark。判断 React 内容提交优先看 `velaros:chat-transcript:committed`；CDP milestone 可能受 dev transform 和主线程忙碌影响而滞后。

## 常用命令

| 命令                                          | 使用场景                                              |
| --------------------------------------------- | ----------------------------------------------------- |
| `bun run dev`                                 | 默认推荐。适合聊天页自改代码，不会自动杀当前 Electron |
| `bun run scripts:run dev:auto`                | 普通本地开发，main/preload 改动后自动重启             |
| `bun run scripts:run dev:sourcemap`           | 调试 main/preload sourcemap                           |
| `bun run scripts:run dev:bind-data-component` | 低频调试 DOM 与组件来源，开启 `data-component`        |
| `bun run scripts:run dev:vite-main`           | 回退旧 Electron Vite main/preload 构建链路            |
| `bun run scripts:run dev:main-build`          | 只构建 main/preload，用于测速                         |
| `bun run scripts:run dev:smoke`               | 跑 Electron dev smoke                                 |
| `bun run scripts:run dev:startup-profile`     | 采样 renderer 首屏、开屏动画退场和关键资源加载时序    |

## 风险控制

这次优化只影响 dev 启动链路，不改变生产构建：

```bash
bun run build
```

生产仍然走 `electron-vite build`，因此 release 产物不吃 fast dev launcher 的风险。

同时保留旧链路兜底：

```bash
bun run scripts:run dev:vite-main
```

如果怀疑某个问题只出现在 fast path，可以用旧链路对比定位。

## 验证记录

本次改动后已验证：

```bash
bun run scripts:run dev:main-build
bun run dev
bun run scripts:run dev:smoke
bun run scripts:run typecheck:node
bun run scripts:run typecheck:web
bunx eslint ...
bun run scripts:run check:architecture
```

`check:architecture` 为 0 failing checks；剩余 info/warn 是仓库既有风格提示，不阻塞。

## 对外表述

可以这样讲：

> 我们把 Electron dev 启动前的主进程构建从 Vite/Rollup 全量 SSR bundle，改成了 esbuild fast path。第三方依赖不再在 dev 阶段被卷入主进程 bundle，sourcemap 和调试插桩也改为按需开启。结果是 main/preload 预构建从 8.71 秒降到约 0.05-0.11 秒，同时保留生产构建链路不变，并提供旧链路一键回退。
