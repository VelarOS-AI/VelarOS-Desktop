# 渲染层陈旧 chunk 自愈

症状：开发版里某条消息或某个页面渲染失败，报 `Failed to fetch dynamically imported module: …/.vite/deps/xxx-HASH.js?v=…`，出在懒加载路径上，页内重试永远无效。本文记成因、现有的几道防线，以及改渲染错误处理或 dev 基建时必须守的规则。

## 成因

1. Vite dev 给 `node_modules/.vite/deps` 下的预构建产物发 `max-age=31536000,immutable`，URL 带 `?v=<browserHash>`；browserHash 由锁文件与配置的哈希加依赖清单派生，不含产物内容。
2. 依赖集没在启动时定死，懒加载路径第一次碰到新依赖就会在会话中途重新预构建，产物整体换名而已打开窗口里的 `?v=` 不变；几个配置不同的 Vite 实例共写同一份缓存，每次启动都会整体重写。
3. Electron 的 HTTP 磁盘缓存跨重启保留：缓存被毒化后，静态依赖图全命中旧缓存，只有没缓存过的懒加载 chunk 真正发请求，而磁盘上的文件已经换名，于是 404。
4. 页内无法恢复：加载失败的模块被浏览器 module map 钉死，同一 URL 的 `import()` 立即拒绝，`React.lazy` 也缓存了 rejection；普通 `location.reload()` 命中 immutable 缓存，不重新验证。

生产版从文件加载（`WindowManager` 用 `loadFile`，开发版才 `loadURL` 到 dev server），常规不会遇到；运行期自愈对两种构建都生效。

## 防线

| 防线                  | 位置                                                                                                                                                | 作用                                                                                                                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 固化依赖集            | `electron.vite.config.ts` 的 renderer `optimizeDeps.entries: ['index.html', 'src/**/*.{ts,tsx}']`（相对 `src/renderer`）                            | 启动时扫全部 renderer 源码（含 `React.lazy` 的字面量 import），依赖集一次定死，不再中途重新预构建；依赖集相同时重复预构建逐字节一致，共写缓存也无害                                              |
| Platform 包变了清缓存 | `scripts/dev/devFast.mjs` 的 `prepareRendererDependencyCache`                                                                                       | 启动前对已安装的 `@velaros-ai/*` 包取指纹（`installedVelarosPackageDistFingerprint`，记在 `node_modules/.cache/velaros-dev/renderer-platform-packages.sha256`），变了就删掉 `node_modules/.vite` |
| 链接包整批刷新        | `devFast.mjs` 的链接包监听，配合 dev server 的 `watch.ignored`（`isLinkedPackageDistPath`）                                                         | 链接包的 dist 重建期间不做逐文件热更新；exports 完整、指纹稳定 1.5 秒后才统一 `invalidateAll` 并整页刷新，窗口读不到半成品                                                                       |
| 启动清 HTTP 缓存      | `ApplicationEnvironment.clearDevHttpCache()`（`src/main/bootstrap/runtime/ApplicationEnvironment.ts`，仅开发版）                                    | 每次启动清默认 session 的 HTTP 缓存，毒化条目活不过一次重启                                                                                                                                      |
| 运行期自愈            | `src/renderer/src/utils/app/staleModuleRecovery.ts` + `renderErrorSelfHealPort` + `App_ReloadWindowIgnoringCache` + 入口的 `vite:preloadError` 监听 | 按错误签名识别，自动绕过 HTTP 缓存硬刷新整个窗口                                                                                                                                                 |

## 运行期自愈

- 识别：`isStaleModuleLoadError()` 按消息签名判断（`StaleModuleErrorPatterns`：Chromium / WebKit / Firefox 的动态 import 失败文案与 `ChunkLoadError`），不误伤其他渲染错误。
- 刷新：`requestStaleModuleRecovery()` 调 `rendererIpc.app.reloadWindowIgnoringCache()`，主进程对发起窗口执行 `webContents.reloadIgnoringCache()`；IPC 不可用时退化为 `location.reload()`。
- 环路保护：sessionStorage 记下上次自愈时刻，60 秒内再撞到就不再自动刷新，改显示手动「重新加载」（`requestStaleModuleRecovery({ force: true })`，同样绕缓存）。
- 错误边界本体是 `@velaros-ai/ui` 的 `RenderErrorBoundary`，Desktop 经 `src/renderer/src/components/shell/RenderErrorBoundary.tsx` 的 `renderErrorSelfHealPort` 接入：`onCaughtError` 触发自愈，`isRecoverableExternally` 让边界跳过 `resetKeys` 自动重试。消息级边界的 `resetKeys` 是 `[message]`，流式更新会不停触发重试，而对钉死的模块每次都必败。
- 降级界面：消息级 `ChatMessageRenderFailureAlert` 对陈旧模块错误不给「重试渲染」，自愈进行中只提示，被环路保护拦下时给绕缓存的「重新加载」；整页兜底 `AppShellRenderFailureResult` 的「重新加载」一律绕缓存。
- 生产构建的预载助手在 chunk 加载失败时派发 `vite:preloadError`：`main.tsx` 在首个动态 import 之前调用 `installStaleModuleRecoveryListener()`，自愈发出即 `preventDefault`。
- 硬刷新不打断主进程里的运行：renderer 重新水合后按投影游标从流恢复日志回放在途输出（见 [chat-session-persistence.md](./chat-session-persistence.md)）。

## 规则

- 资源加载失败要刷新时，只能走 `requestStaleModuleRecovery()` / `rendererIpc.app.reloadWindowIgnoringCache()`：普通 `location.reload()` 在 immutable 缓存下不重新验证，治不了。
- 陈旧模块错误不加页内重试（module map 钉死，必败）；新的错误签名加进 `StaleModuleErrorPatterns`。
- 新起任何 Vite server 实例都要配独立的 `cacheDir`（绝对路径，别放进源码树），或保证与 renderer 配置逐项一致。插件名列表参与配置哈希，配置不同就会反复重写共享的 `node_modules/.vite`。目前仓库只有 `devFast.mjs` 起的一个 renderer dev server（端口 5200），`dev:smoke` 也经它启动。
- 新增顶层懒加载入口不用改 `optimizeDeps.entries`（全源码 glob 已覆盖）；新增独立 html 入口要加进去。
- `optimizeDeps.entries` 不参与配置哈希：改它不会作废现有缓存，改完后第一次启动增量补齐一次，之后稳定。

## 验证

- 冷启动后看 `node_modules/.vite/deps/_metadata.json` 的 `optimized`：只在懒加载路径上用到的依赖也应在列。
- 模拟：开发版运行中把 `.vite/deps` 里某个懒加载 chunk 改名，再触发用到它的界面，应看到「界面资源已更新，正在自动恢复…」或消息级的恢复提示，随后窗口自动硬刷新、渲染恢复，主进程的运行不中断。
