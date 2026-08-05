# Browser Runtime

## 模块范围

> 包位置提醒：`@velaros-ai/browser`（`./core` `./runtime` `./tools` `./composition` 四个 subpath 分区）与
> `@velaros-ai/agent` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/{browser,agent}`）；
> 下文 `packages/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- Browser runtime package：`packages/browser/src/runtime/**`
- Browser tools package：`packages/browser/src/tools/**`
- Browser renderer composition package：`packages/browser/src/composition/**`
- Main auto snapshot bridge：`apps/desktop/src/main/BrowserSnapshot.ts`
- Browser 空间服务：`apps/desktop/src/main/browser/DesktopBrowserService.ts`

## 职责

- 管理 Electron browser session、页面导航、脚本执行、等待、截图和 artifact。
- 通过 `BrowserPageDriver` 隔离页面自动化驱动；默认驱动包裹内嵌 WebView 的 `WebContents`，外部浏览器可通过 `CdpBrowserPageDriver.connect(webSocketDebuggerUrl)` 接入，或由 `CdpExternalBrowserLauncher` 启动 Chrome/Chromium 后复用同一 inspection/action 协议。
- Browser page window state 会返回 `driverKind`，让上层明确当前受控页面来自内嵌 WebView 还是外部 CDP driver；后续 tabs/target 管理应基于这个状态分流。
- `browser:list_page_targets` 枚举当前受控页面 target：WebView 返回单个 synthetic `current` target，外部 CDP driver 尝试读取 DevTools `/json/list` 的 page target；它只读库存。
- `browser:switch_page_target` 把后续 browser 工具绑定到指定外部 CDP page target；它通过 target id 重新连接 page driver，并保留同一个外部浏览器 host。
- 外部 CDP browser host 生命周期和 page driver 生命周期分离：page driver `dispose()` 只释放当前页面连接，关闭由 launcher 创建的 Chrome/临时 profile 必须走 launch session/runtime session 的 host disposal。
- 外部 CDP transport close 是生命周期信号：socket close 必须让 `CdpBrowserPageDriver` 进入 destroyed；runtime 发现缓存 driver 已 destroyed 时必须走完整 external session disposal 回收 launcher host，不能只删除 map。
- 浏览器 pending permission 只注册到主进程 `RendererPermissionRequestGateway`；`BrowserSessionManager` 不直接写 `defaultSession.setPermissionRequestHandler`，避免覆盖 renderer IPC 权限准入。
- 外部 CDP driver 负责补齐 WebView 不具备的浏览器级能力：真实 cookie jar 读取、下载事件、权限授予、PDF/截图导出、文件上传和网络错误诊断。
- `browser:observe_actions` 借鉴 Stagehand observe 思路，但只基于本地 inspection 生成带 `actionId`、`preview`、`replay` 和兼容 `actionInput` 的动作候选，不引入外部 LLM 或 Stagehand 运行时依赖。
- `browser:observe_actions` 支持 Stagehand-style `ignoreSelectors`：候选生成前在 inspection 脚本内过滤对应子树，用于排除 cookie banner、固定导航、广告和侧栏等噪音区域。
- `browser:observe_actions` 会把 `<input type="file">` 生成为 `upload` 候选，`replay.tool` 指向 `browser:upload_file` 并要求补 `filePath`；不要把文件上传伪装成 `browser:act target fill`。
- inspection snapshot 和 target attributes 会保留 file input 的 `accept` / `multiple`，便于模型选择合适文件并判断是否支持多文件。
- `browser:extract action=page_content` 也支持 `ignoreSelectors`，在 clone 后移除噪音子树再导出 plain / markdown / html，不破坏真实页面 DOM。
- 在 `BrowserToolContext` 统一执行 browser action policy；策略支持 allow、deny、confirm 和 `*`，在调用底层 runtime 前裁决。
- 协调浏览器内用户操作和模型工具操作：后台记录用户活动、在模型浏览器动作前等待用户空闲，并把用户活动摘要提供给下一轮 prompt。
- 构建 browser 页面 inspection / interaction / recipe 所需脚本。
- target action 支持 `click`、`fill`、`select`、`clear`、`select_all`、`scroll_into_view`、`focus`、`hover`、`check`、`uncheck`；其中 `select` 面向原生 `<select>`，支持单值/多值并在 option 未命中时返回可选项摘要，`clear`/`select_all` 面向输入控件和可编辑文本，`scroll_into_view` 只把目标滚动到视口中心。
- target action 的 stale target fallback 会在 selector/属性线索失效时，按 role/text/name 在表单控件、链接、按钮和常见 ARIA 交互角色中重新找候选。
- inspection/action target hint 支持一层同源 iframe 上下文：target.frame 记录 iframe 的 css/name/title/url，action 脚本先定位 frame 再在 frame document 内定位目标；跨域 iframe、OOPIF 和递归 frame traversal 不属于当前 JS 注入路径。
- `press_key` 会在 runtime/driver 边界归一化 `Ctrl+a`、`Command+Shift+p` 等组合键，等价于显式传 `key` 加 `modifiers`。
- `browser:act action=drag` 复用 target hint 解析 source/target 中心点，再通过 WebView/CDP driver 的坐标拖拽执行，避免模型直接拼底层 mouseDown/mouseMove/mouseUp 序列。
- target click 如果被 overlay/dialog/banner 覆盖，会返回 `targetBlocker` 和遮挡场景专属 `nextActions`；这种情况不走坐标恢复，必须先处理遮挡元素并重新 observe/inspect。
- `browser:capture_screenshot annotateElements=true` 会在截图 metadata 中同时返回 `elementLabels` 和可读 `elementLegend`；legend 条目的 `target.ref` 形如 `@e1`，可在页面变化前直接交给 `browser:act`，避免模型只能从图像里猜编号含义。
- `browser:query_elements`、`browser:wait_for_selector` 和 `browser:act action=wait_for_selector` 支持 Stagehand-style 的一层同源 iframe selector hop，例如 `iframe[name="checkout"] >> .ready`；跨域 iframe、OOPIF 和递归 frame traversal 仍不属于当前页面脚本路径。
- `browser:act action=wait_for_url` 通过 `waitForPage({ urlPattern })` 等待当前页面 URL 命中字符串或 `*` 通配模式，内嵌 WebView 和外部 CDP driver 共用同一页面脚本。
- `browser:act action=wait_for_function` 通过 `waitForPage({ functionExpression })` 轮询页面 JavaScript 表达式直到 truthy，用于等待 SPA 状态、全局变量或自定义 DOM 条件。
- `browser:act action=wait_for_text` 通过 `waitForPage({ text })` 轮询页面正文文本，覆盖 toast、异步结果标题和加载完成文案等常见等待场景。
- `browser:act action=wait loadState=networkidle` 借鉴 agent-browser 的 load-state 等待语义：内嵌 WebView 复用 `BrowserPageWaiter.waitForNetworkIdle`，外部 CDP driver 根据 `Network.*` 事件等待 pending 请求清空并保持短暂空闲，再返回统一 `BrowserPageWaitResult`。
- `browser:wait_for_pending_event` 轮询当前 session 的 pending dialog/download/permission 事件，用于触发下载或权限请求后等待事件出现；事件处理仍由对应 handle 工具完成。
- `browser:list_console_events` 复用 page diagnostics 中已捕获的 console 事件，支持按 level、errorsOnly 过滤并重算 summary，用于快速定位前端运行时报错。
- `browser:list_page_errors` 复用 page diagnostics 中已捕获的未处理页面异常；外部 CDP driver 会监听 `Runtime.exceptionThrown` 并以 `page-error` 诊断返回。
- `browser:list_network_events` 复用 page diagnostics 中已捕获的网络错误/异常事件，支持按 status、resourceType、failedOnly 过滤并重算 summary；它不是完整 HAR 工具。
- `browser:get_network_request` 和 `browser:get_network_response_body` 基于已捕获的 CDP requestId 读取请求/响应详情和响应体，适合调试 API 返回、状态码、headers、postData 和截断后的 body；内嵌 WebView 当前不提供该能力。
- **登录墙是两层不是一层**：检测启发式（`core/BrowserLoginDetection.ts`，截图元数据与 inspection 脚本共用同一份片段）只回答「这一页看起来是不是登录墙」；真正停下来等人的是门控层 `core/BrowserLoginGate.ts` + `tools/LoginGate.ts` 的 `withBrowserLoginGate` 装饰器——命中即经宿主 ApprovalPort 弹**必须人工裁决**的卡，用户完成后重读页面，并把结论写进结果的 `loginGate`（渲染层的「登录待处理 / 登录后继续」读它）。装饰器只包 `inspectPage` / `captureScreenshot` 两条读正文的路：`navigatePage` 没有正文可判，额外发一次 `evaluateScript` 既多一次页面往返、又会撞上浏览器动作策略里 `evaluate` 那条门。每个站点每会话只问一次（`BrowserLoginGateLedger`），避免误判把会话钉死在过不去的门上。按拦截三分法（[design-principles.md](../design-principles.md) §7）它是「等待用户裁决的页面事件」，与 dialog / download / permission 同类。
- **浏览器工具在绑根空间客居**：七页 browser 分类对 `binding === 'root'` 的空间（project、以及继承 project 配方的 game）声明为**可用但不常驻**（mod 贡献里只写 `availableInSpaces`，不写 `residentInSpaces`）。目的是让「起服务，打开 localhost:3000 看看渲染对不对」这件前端最高频的事在项目空间里做得成——`browser:enter_site` 没有 `isAvailable` 门，可自举，其余工具随后可用。常驻档仍只属于浏览器空间。
- 提供 browser 工具 schema 和执行入口。
- 将页面 ready 后的 snapshot/recipe artifact 写入 browser workspace。
- **站点工作区按站点分格，不按会话**（`<userData>/browser-sites/<site>`，与登录态全局 partition、站点记忆按 origin 分格同轴，兑现空间 manifest 的 `identityStrategy: 'origin'`）。旧的会话内路径（`<session>/browser/<site>`）作为只读历史根挂在 `BrowserSiteContext.legacyWorkspaceRoots` 上：**写只写新位置，读不到才回退**，列目录取并集且同名以新位置为准。刻意不做一次性搬迁脚本——搬迁要在启动路径上遍历用户全部会话目录，搬到一半失败比不搬更糟。用户脚本随之升格成 `<userData>/browser-sites/_user-scripts`（跨会话共享）。
- **制品面板的「干跑 recipe」走 IPC 直调**（`Browser_DryRunRecipe` → `DesktopBrowserService.dryRunRecipe` → `runBrowserRecipeDryRun`），与模型走的 `browser:recipe action=run_skeleton dryRun=true` 共用同一个执行器，结果落在面板自己的预览区。UI 动作不许往输入框塞一句点名工具的提示词：那段字符串与工具契约没有任何机械联系，工具收门面之后没有门拦得住它。
- `@velaros-ai/browser/composition` 只把受控页面投影为 renderer-neutral 的 active、activation token、
  page 元数据和宿主 render boundary；它不拥有 Electron、WebView、CDP、IPC 或 Chat。

## 开源参考取舍

这轮吸收参考了本地 `agent-browser` 和 Stagehand 源码，但目标是增强当前 VelarOS browser runtime，不复制它们的完整产品形态：

- 已吸收：类似 Playwright 的 driver 边界。`BrowserPageDriver` 把内嵌 WebView 和外部 CDP browser 放到同一套页面协议下，工具层优先复用现有 `inspectPage` / `actOnPage` / `waitForPage` / artifact 流程。
- 已吸收：agent-browser 的外部浏览器能力分层。当前只落当前系统需要的 target 切换、cookie/storage、下载/权限/PDF/upload、网络诊断、响应体读取、networkidle 等待和 emulation 控制，不引入独立 daemon 或另一套 CLI/MCP 注册中心。
- 已吸收：Stagehand observe/extract 的噪音过滤和动作候选思路。当前实现只基于本地 inspection 产出可 replay 的 `browser:observe_actions`，并在 `browser:extract action=page_content` 支持 `ignoreSelectors`；动作候选覆盖原生 select/checkbox/file input 和 upload replay，不接入 Stagehand LLM observe/act 运行时。
- 已吸收：Stagehand 的 iframe 使用体验中最小有收益部分。当前支持一层同源 iframe selector hop 和 target frame hint，让常见嵌入式 checkout/form 可操作。
- 已暂缓：完整 OOPIF/frame registry/deepLocator/shadow DOM traversal。这需要把 frame session 变成一等 runtime 状态，当前系统还没有对应 UX 和工具状态模型；先保留一层同源 iframe，避免隐藏全局 frame 状态污染后续工具调用。
- 已暂缓：HAR/trace/profiling artifact。当前 `browser:list_network_events`、`browser:get_network_request` 和 response body 已覆盖调试 API 的主要需求；只有当用户需要可导出的 HAR/trace 文件时再加 artifact 管线。
- 已暂缓：clipboard/native OS API 和 agent-browser 的 `frame_switch` / `frame_main` 全局模式。当前 browser 工具尽量把上下文放进目标 hint 和显式参数，避免工具之间共享隐式浏览器状态。

## 不负责

- 不决定 agent 角色或 prompt。
- 不直接管理 workspace root 授权。
- 不把 browser 工具注册进 ToolRegistry；注册由 main tools 完成。
- Browser runtime 不拥有 React composition；Desktop renderer adapter 位于
  `apps/desktop/src/renderer/src/runtime/browser/**`。

## 入口文件

- `packages/browser/src/core/BrowserPageDriver.ts`（host 无关 driver 契约）
- `packages/browser/src/runtime/ElectronWebContentsBrowserPageDriver.ts`（Electron webview driver 实现）
- `packages/browser/src/core/CdpBrowserPageDriver.ts`
- `packages/browser/src/core/CdpExternalBrowserLauncher.ts`
- `packages/browser/src/core/CdpWebSocketTransport.ts`
- `packages/browser/src/runtime/ElectronBrowserRuntime.ts`
- `packages/browser/src/core/BrowserActivityCoordinator.ts`
- `packages/browser/src/runtime/BrowserSessionManager.ts`
- `packages/browser/src/runtime/BrowserPageWaiter.ts`
- `packages/browser/src/core/BrowserWorkspaceArtifactManager.ts`
- `packages/browser/src/core/BrowserActionPolicy.ts`
- `packages/browser/src/tools/Collection.ts`
- `packages/browser/src/tools/Recipe.tool.ts`
- `packages/browser/src/composition/BrowserCompositionProvider.tsx`
- `apps/desktop/src/renderer/src/runtime/browser/desktopBrowserCompositionAdapter.ts`
- `apps/desktop/src/main/BrowserSnapshot.ts`
- `apps/desktop/src/main/browser/DesktopBrowserService.ts`

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
