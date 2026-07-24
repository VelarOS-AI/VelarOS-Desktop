# 渲染层陈旧 chunk 根治：机制、四层防御与铁律

2026-07 根治「这条消息渲染失败 / `Failed to fetch dynamically imported module: .../.vite/deps/xxx-HASH.js?v=...`」。
此错误曾长期高频出现在聊天消息渲染（代码块/mermaid/主题等懒加载叶子 chunk），重试按钮永远无效，
只能重启 dev 缓解且会复发。本文是单一权威记录，改动渲染错误处理或 dev 基建前必读。

## 根因链（已逐层实证）

1. **依赖预构建集合不固化**：renderer 原本没有 `optimizeDeps` 配置，Vite 只从 `index.html` 静态爬。
   懒加载路径（`React.lazy` / streamdown 的动态主题 import）首次触达新依赖会触发**会话中途 re-optimization**，
   `.vite/deps` 下所有 chunk 按内容重新取名。
2. **多实例共写一份缓存**：仓库内曾有 4 类进程共写 `node_modules/.vite/deps`（app dev server、
   组件库预览 server、dev:smoke、dev:startup-profile）。组件库 server 插件集不同 → config hash 必不同 →
   **每次启动必定整体重写** deps 产物（hash 乒乓）。
3. **`?v=browserHash` 在同配置重写间保持不变**：browserHash 只由 lockfile+config+依赖集派生，
   不含产物内容。Vite 给 deps 产物发 `max-age=31536000, immutable`，Electron 的 HTTP 磁盘缓存
   **跨 app 重启持久**。缓存被毒化后：静态依赖图全部命中旧缓存，只有未缓存过的懒加载叶子 chunk
   真正发请求 → 磁盘上文件已换名 → 404。这就是「永远是带代码块的消息炸」且重启 app 无效的原因。
4. **页内恢复数学上不可能**：加载失败的 module 被浏览器 module map 永久钉死（同 URL 的 `import()`
   秒拒），`React.lazy` 又缓存 rejection。旧「重试渲染」按钮 + `resetKeys=[message]` 流式自动重试
   曾造成单条消息 127 次无效重试风暴。Vite 对缺失产物只回 504/404，**不会**触发任何自动 reload。

## 四层防御（全部落地）

| 层 | 位置 | 作用 |
| --- | --- | --- |
| ① 预构建固化 | `electron.vite.config.ts` renderer `optimizeDeps.entries`（全源码扫描，glob 相对 `apps/desktop/src/renderer`） | 依赖集启动时一次定死：不再有中途 re-optimization；依赖集相同时重复预构建**逐字节一致**，并行覆写变无害 |
| ② 缓存隔离 | `scripts/dev/devComponentLibraryBrowser.mjs` 独立 `cacheDir`（`node_modules/.vite-component-library`，绝对路径） | 消灭唯一的必然覆写者 |
| ③ 启动清毒 | `ProcessEnvironment.clearDevHttpCache()`（仅 dev） | 每次启动清 default session HTTP 缓存，历史毒化条目无法跨启动存活；嵌入式浏览器走独立 partition 不受影响 |
| ④ 运行期自愈 | `staleModuleRecovery.ts` + `RenderErrorBoundary` + `App_ReloadWindowIgnoringCache` IPC + 入口 `vite:preloadError` 监听 | 撞上即按错误签名识别 → 自动**硬刷新**（`webContents.reloadIgnoringCache()`，绕 immutable 缓存）；60s sessionStorage 环路保护；被保护拦下时降级为手动「重新加载」卡（绕缓存版）；陈旧类错误跳过 `resetKeys` 自动重试杜绝风暴 |

## 铁律

- **普通 `window.location.reload()` 治不了这个病**（immutable 缓存在普通 reload 下不重新验证）。
  任何「资源加载失败 → 刷新」的兜底必须走 `rendererIpc.app.reloadWindowIgnoringCache()` /
  `requestStaleModuleRecovery()`。
- **不要给陈旧模块错误加页内重试**（module map 钉死，必败）；识别函数是
  `isStaleModuleLoadError()`，新错误签名往 `StaleModuleErrorPatterns` 里加。
- **新起任何 vite server 实例必须配独立 `cacheDir`**（绝对路径，别落进源码树），或保证与
  app dev server 配置逐项一致。插件名列表参与 config hash——插件集不同 = 必然重写共享缓存。
- renderer 新增顶层懒加载入口文件不需要动 `optimizeDeps.entries`（全源码 glob 已覆盖）；
  但若新增**独立 html 入口**，要把它加进 entries。
- `optimizeDeps.entries` 不参与 config hash：改它不会作废现有缓存，改完后第一次重启会
  增量补齐缺失依赖并重排产物（一次性、无害），之后稳定。

## 验证方式

- 冷启动后看 `node_modules/.vite/deps/_metadata.json` 的 `optimized` 数量应远超旧的 52
  （懒加载依赖全部在列，如 streamdown chunks、mermaid）。
- 真机模拟：app 运行中把 `.vite/deps` 里某个懒加载叶子 chunk 改名 → 发一条带代码块的消息 →
  应看到「界面资源已更新，正在自动恢复…」瞬时卡片 → 窗口自动硬刷新 → 消息正常渲染，
  且主进程流不中断（renderer 重挂后经 pending log 回放补齐）。
