# 吸收一致性审计 —— opencode / reasonix / agent-browser 融合后的边界对账

> 日期：2026-06-20
> 范围：本轮把 opencode、reasonix、agent-browser 等开源能力吸收/蒸馏进 VelarOS 后，沿架构地图五条链 + 三条吸收边界（browser / context / permission）对账。
> 方法：沿用 [design-debt-audit.md](./design-debt-audit.md) 的尺子 —— 找“同一意图的多套平行机制”“按实现而非意图切分的接口”“资源生命周期/契约不变量被违反”。所有结论经代码核实，附 `file:line`。
> 定位：分析与架构调整建议；B/C/D/E 已在本轮处理，A 仍为后续结构债。

---

## 总体结论

- **agent-runtime 侧（opencode/reasonix 吸收）吸收质量高**：`ContextEpoch`、`ToolOutputStore`、`tool-materialization`（即 commit 里的 “tool matrix”）都已落到 kernel 契约并接进执行链 + 源级测试；包级内核无 Electron/browser import，arch-guard 守得住。
- **browser 侧（agent-browser 吸收）已先排掉 P0/P1 生命周期与权限面风险**：外部 CDP 死亡清理、turn route identity、renderer IPC admission 命名、`defaultSession` permission request 单一 owner 均已落地。剩余最大结构债是 `ElectronBrowserRuntime` 的双通路分叉。

---

## A.【小步推进中 · 最高优先】`ElectronBrowserRuntime` 成为双血统 god class

| 维度 | 现状 |
|---|---|
| 行数 | `ElectronBrowserRuntime.ts` **5450 行**（本轮 +2325） |
| 承载的通路 | 旧：Electron WebContents 内嵌 webview；新：外部 CDP 浏览器（`externalPageSessions`） |
| 分叉密度 | 全类 **38 处** `getExternalPageSession(sessionId)` 后 if/else 分叉（[ElectronBrowserRuntime.ts:805](https://github.com/VelarOS-AI/VelarOS-Browser/blob/main/packages/browser-runtime/src/ElectronBrowserRuntime.ts)） |
| 命名漂移 | 类名仍叫 `ElectronBrowserRuntime`，但已不止 Electron —— 它现在还编排外部 Chrome 进程；架构地图里登记的职责（“Electron browser session”）已与实现不符 |

**问题**：两条传输语义完全不同的通路（进程内 webview vs 进程外 CDP）共享一个对象、靠 external-session 运行时分支区分，等于把“传输实现”铺满整个类体。每个方法都要记得“先取 external，再 fallback session”，漏一处就是一个静默 bug；后续任何一条通路的演进都要在 5400 行里穿行。

**建议（架构调整）**：
1. 把 `BrowserPageDriver` 抽象抬成**唯一对外契约**，让 `ElectronBrowserRuntime` 退化为“按 sessionId 取一个 driver 然后调用”的薄编排层 —— webview 与 external 各自实现 driver，runtime 不再 if/else。`BrowserPageDriver` 接口已存在（[BrowserPageDriver.ts](https://github.com/VelarOS-AI/VelarOS-Browser/blob/main/packages/browser-core/src/BrowserPageDriver.ts)，随批 3 抽入 `@velaros-ai/browser-core`），webview 侧也已有 `ElectronWebContentsBrowserPageDriver`（`@velaros-ai/browser-runtime`），缺的是把 runtime 里的外部 session 分支收敛到 driver 多态。
2. 重命名 runtime（如 `BrowserSessionRuntime`）并同步更新 [architecture-map.md](./architecture-map.md) 职责表。
3. 把“webview 通路 vs external 通路二选一、不得共存于同一方法”写成 arch-guard / 源级防回潮测试，防止再长回分支。

**本轮已做的防回潮**：`launchExternalBrowserPage` 不再 attach 后二次走 external-session 分支；新增源级预算测试，限制 `getExternalPageSession(` 分叉点不超过 39。

**已落地（第 1 步）**：
1. `ElectronWebContentsBrowserPageDriver` 补齐 `setViewport` / `getPageZoomFactor` / `setPageZoomFactor`，把 webview 的现有行为封进 driver。
2. `ElectronBrowserRuntime` 新增 `getLivePageDriverSessionUnlocked` 与 `refreshPageDriverSessionState`，让 `setViewport` / `setPageZoom` 只拿 driver 调用，不再在方法体里按 external/webview 分叉。
3. 源级防回潮测试把 `getExternalPageSession(` 预算从 39 收紧到 38，并锁定 viewport/zoom 方法不得直接调用 `getExternalPageSession(`。

---

## B.【已处理 · 原最高优先】外部浏览器死亡时无人清理

原问题：CDP socket close 不会让 `CdpBrowserPageDriver` 进入 destroyed；runtime 命中 destroyed driver 时只删 map，不回收 launcher host。

**已落地**：
1. `CdpWebSocketTransport` 暴露 `onClose` 回调；`CdpBrowserPageDriver` 订阅 close 并在 close 时 `dispose()`。
2. `getExternalPageSession` 的 destroyed-driver 分支走 `disposeExternalPageSession(session)`，回收 downloads、driver 和 host。
3. 补回归测试：模拟 socket close → driver destroyed；模拟 runtime 命中 destroyed cached driver → host disposed。

---

## C.【已处理 · 原 P1】`StreamTurnContextPayload` 类型一肩挑两职

原问题：`StreamTurnContextPayload` 是 debug projection，但执行路由直接吃完整 payload，容易让 telemetry/debug payload 回潮成第二真相源。

**已落地**：
1. 新增 `AgentTurnRouteIdentity`，把 `roleId / workflowType / expectedOutput` 从完整 debug payload 中抽成独立路由身份。
2. `ExecutionWorkflowRouteHelper` 新增 `resolveFromRouteIdentity(identity)`；旧 `resolveFromTurnContext(payload)` 保留兼容，但只抽取 identity 后委托。
3. 补回归测试：执行路由可只凭 route identity 解析 workflow、expected output 和执行计划，不需要完整 turn context debug payload。

---

## D.【已处理 · 原 P2】两个 “permission” 概念并存

原问题：kernel 侧 `KernelPermissionPolicy` 是 tool allow/ask/deny 纯策略；宿主侧 `DefaultSessionPermissionPolicy` 实际是 renderer IPC 权限准入。二者不是双真相，但命名容易误读。

**已落地**：
1. 宿主侧改为新入口 `RendererIpcAdmission`，导出 `shouldAdmitRendererIpcPermission` 与 `resolveTrustedRendererIpcOrigins`。
2. 旧 `DefaultSessionPermissionPolicy` 保留兼容 wrapper，避免一次性破坏外部调用。
3. 测试名称和主流程调用点改用 renderer IPC admission 语义。

---

## E.【已处理 · 原 P1】`defaultSession` 权限面无单一拥有者

原问题：bootstrap 与 browser runtime 都向同一个 `defaultSession` 写 `setPermissionRequestHandler`；Electron request handler 是单例，最后写入者赢，导致权限面靠隐式协调维持一致。

**已落地**：
1. 新增 `RendererPermissionRequestGateway`，由它唯一写入 `setPermissionRequestHandler`。
2. bootstrap 只注册 renderer IPC admission handler；browser runtime 只通过 `registerPermissionRequestHandler` 注册浏览器权限 handler。
3. `BrowserSessionManager` 不再直接写 Electron session request handler。
4. 补防回潮测试：`ProcessEnvironment` 与 `BrowserSessionManager` 源码不得直接调用 `.setPermissionRequestHandler(`；gateway 行为测试覆盖 browser handler 注册/注销后仍复用同一个 session handler。

---

## K.【已处理 · P1 · 数据丢失】History 聚合预算截断绕过 ToolOutputStore

原问题：[sanitize.ts](https://github.com/VelarOS-AI/VelarOS-Kernel/blob/main/packages/agent-runtime/src/agent/history/sanitize.ts) 的 `enforceAggregateToolResultBudget` 在聚合 tool-result 超预算时把旧结果替换为 `{__truncated:true, originalLength}`。这条路径没有 `payloadRef`，也没有 `recall_context` 取回提示，等于不可逆销毁工具输出。对比 [microCompaction.ts](https://github.com/VelarOS-AI/VelarOS-Kernel/blob/main/packages/agent-runtime/src/agent/history/microCompaction.ts) 已经有“压缩 + 可回取”占位。

**验收**：超预算结果必须换成带 `payloadRef` 和取回提示的占位，而非丢弃原文；防回潮测试要证明超预算截断后仍能经 `payloadRef` / `recall_context` 取回原文。

**已落地**：
1. `sanitizeModelHistory` 增加 `toolResultPayloadRefs` 输入；`enforceAggregateToolResultBudget` 超预算时优先生成 `tool-payload-ref` 占位，包含 `payloadRef`、`payloadHash`、`originalLength` 和 `recall_context(refKind:"payload-ref")` 取回提示。无 payloadRef 的兼容路径仍保留旧摘要。
2. `compileProviderSendRequest` 在有 `ContextPayloadStore` 时先为原始历史工具结果生成 payload refs，再执行 provider history sanitize，避免 aggregate budget 先销毁原文。
3. 补防回潮测试：`sanitizeModelHistory preserves aggregate budgeted tool results through payload refs` 构造多条低于单条上限但总量超 aggregate 上限的旧工具结果，断言截断后不再出现 `__truncated`，且能通过 payloadRef 在 store 中取回原文。

---

## J.【已处理 · P1】`KernelPermissionPolicy` 零生产接线

原问题：已删除的 `packages/agent-runtime/src/kernel/permission-policy.ts` 是纯 tool allow/ask/deny 策略，但生产决策没有接到它，实际权限/审批仍由 execution policy、工具自报风险和宿主 `ToolContext` 并行决定。

**决策要求**：二选一并写明理由：
1. 把 `KernelPermissionPolicy` 接到 `ExecutionPolicy.prepareExecution` 成为唯一决策源，`ToolContext` 退化为 ApprovalBroker 适配器。
2. 删除该未接线模块及其 re-export。

**验收**：不允许继续保留“既有契约又不接线”的状态；防回潮测试锁定权限决策只有一处真相源。

**已落地**：
1. 选择方案 (b)：删除未接线模块及 re-export。理由：当前生产权限决策已经集中在 `ToolExecutionPolicy.prepareExecution`、工具效果评估和宿主 `ToolContext` 审批桥上；`KernelPermissionPolicy` 没有生产调用者，强行接入会扩大现有审批语义和迁移风险。
2. 删除 `packages/agent-runtime/src/kernel/permission-policy.ts` 和旧的纯策略单测，移除 `packages/agent-runtime/src/kernel/index.ts` re-export。
3. 补防回潮测试：`KernelPermissionDecisionSource.test.ts` 断言未接线 policy 文件不得回潮，kernel index 不得继续 re-export，生产权限入口仍由 `ToolExecutionPolicy.prepareExecution` 承担。

---

## I.【已处理 · P1】Provider 缓存 quirk 泄漏进 agent loop

原问题：`packages/agent-runtime/src/agent/model-request-options.ts`（已删除）和 turn loop 里出现 provider wire 字段，例如 `anthropic.cacheControl`、`openai.promptCacheKey`。这违反“Provider quirks stay below model runtime”的边界。

**验收**：agent-runtime 只表达 provider-neutral 缓存意图，例如 `cacheBreakpoint:{stablePrefixChars}` / `promptCacheKey`；`anthropic.cacheControl` / `openai.promptCacheKey` 下沉到 `packages/model-runtime` 的 provider adapter；防回潮测试断言 `packages/agent-runtime` 源码不再出现 `'anthropic'` / `'openai'` 字面 provider 名。

**已落地**：
1. `packages/agent-runtime` 删除旧 `model-request-options.ts` 实现；`StreamTurn`、`QueryTurn`、`ProviderSendRequest` 只写入 `velaros` provider-neutral cache hint，并保留 agent-runtime public re-export 兼容入口。
2. `packages/model-runtime/src/PromptCacheModelOptions.ts` 新增 prompt cache wrapper：adapter 创建的 `LanguageModel` 在 `doGenerate` / `doStream` 前把 `velaros.promptCacheBreakpoint`、`velaros.promptCacheKey` 翻译为 provider wire 字段，同时剥掉内部 `velaros` namespace。
3. provider raw chunk 文本提取和 providerMetadata cache-write token 路径读取也下沉到 model-runtime，agent-runtime 只保留窄 re-export / helper 调用。
4. 补防回潮测试：`ProviderCacheBoundary.test.ts` 源码扫描 `packages/agent-runtime/src`，断言不再出现 `anthropic` / `openai` provider 字面量；`PromptCacheDelivery.test.ts` 覆盖 agent-runtime 中性 hint 和 model-runtime wire 翻译。

---

## F.【已处理 · P1】主窗口 webPreferences 安全位未钉死

原问题：[WindowManager.ts](../apps/desktop/src/main/bootstrap/WindowManager.ts) 的 `createWindowOptions` 在 `webPreferences` 里先设置默认项，再展开 `windowOptions.webPreferences`。调用方可以静默覆盖 `contextIsolation` / `nodeIntegration` / `sandbox` 等安全位。

**验收**：把 `contextIsolation: true`、`nodeIntegration: false`、`sandbox` 显式写在 `...windowOptions.webPreferences` 展开之后；防回潮测试断言主窗口最终这三位恒定。

**已落地**：
1. `createWindowOptions` 保留调用方 `webPreferences` 展开，但在展开后强制覆盖 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，调用方不能再降级主窗口安全位。
2. 补防回潮测试：`WindowManagerWebPreferencesSecurity.test.ts` 源码锁定安全位必须位于调用方 `webPreferences` spread 之后。

---

## G.【已处理 · P1】preload 暴露通用 `electronAPI`，IPC 缺运行时白名单和 sender 校验

原问题：[apps/desktop/src/preload/index.ts](../apps/desktop/src/preload/index.ts) 暴露 `@electron-toolkit/preload` 的通用 `electronAPI`，renderer 侧 typed IPC 依赖编译期类型，运行时没有 channel 白名单；main 侧共享 IPC 包装层没有对高危 channel 做 sender origin 校验。

**验收**：用手写窄 `contextBridge` 替换通用 `electronAPI`，只转发已知 `IpcChannel` 集合，不暴露裸 `ipcRenderer`；命令执行/文件写类 channel 在共享 `ipcMain` 包装层加 `senderFrame` origin 校验。防回潮测试覆盖未知 channel 被拒、非应用源 frame 调高危 channel 被拒。

**已落地**：
1. `packages/ipc` 从 `IpcChannel` 派生运行时 `KnownIpcChannelSet` / `isKnownIpcChannel`，preload 与 main 不再各自维护白名单字符串。
2. `apps/desktop/src/preload/index.ts` 改为手写窄 `contextBridge`，只暴露 `invoke/send/sendSync/on/once` wrapper；未知 channel 在转发前抛错，不再暴露 `@electron-toolkit/preload` 的通用 `electronAPI`。
3. `BaseIpcAdapter` 在共享注册包装层对高危请求调用 `assertTrustedIpcSender`；命令执行、文件写入/删除、git/worktree/config/session 等副作用 channel 会校验 `senderFrame` / `sender` 来源是否为 `file:`、`app:` 或 dev renderer trusted origin。
4. 补防回潮测试：`PreloadIpcBridge.test.ts` 覆盖未知 channel 被拒和 wrapper 非裸透传；`IpcSenderSecurity.test.ts` 覆盖非应用源 frame 调高危 channel 被拒。

---

## H.【已处理 · P1】`ChatContext` value 未 memo 导致流式期全树重渲

原问题：[useChat/index.tsx](../apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx) 每次 render 新建 `ChatContext.Provider value`，流式 delta 会让只关心会话列表的消费者跟着当前会话消息重渲。

**验收**：`ChatContext` 拆 state / actions 双 context；actions 用 `useMemoizedFn` 一次 memo；state 再按低频会话列表 / 高频当前会话 messages 切片，使 Sidebar 脱离流式订阅。防回潮测试：流式 delta 不触发 Sidebar 重渲。

**已落地**：
1. `ChatProvider` 拆出 `ChatActionsContext`、`ChatSessionActionsContext`、`ChatSessionListContext`、`ChatCurrentSessionContext`、`ChatPagingContext`；`useChat()` 保持兼容返回完整 API。
2. 新增 `useChatSessionList()` 给 Sidebar 使用，只订阅低频 `ChatSessionListItem[]`、active id、删除状态和 session 操作，不再读取当前会话 messages/runtime。
3. 低频 session-list item 不携带 `messages`，并在 streaming 中避免用逐 delta 变化的 `updatedAt` 更换列表引用；SidebarRow 用 `isEmpty` 判断空会话。
4. 补防回潮测试：`AppRenderCostBoundary.test.ts` 断言 Sidebar 只能使用低频 chat session list slice、不得调用完整 `useChat()`，并锁定 `ChatContext` 拆分与 SidebarRow 不读 `session.messages`。

---

## L.【已处理 · P2】内核 in-memory Store 缺生命周期回收

原问题：[session-lane.ts](https://github.com/VelarOS-AI/VelarOS-Kernel/blob/main/packages/agent-runtime/src/kernel/session-lane.ts)、[background-jobs.ts](https://github.com/VelarOS-AI/VelarOS-Kernel/blob/main/packages/agent-runtime/src/kernel/background-jobs.ts) 等内存 store 缺 session 级释放或终态淘汰，长生命周期桌面会话会累积状态。

**验收**：session 级 store 加 `dropSession(sessionId)` 并在会话/execution 结束调用；background job 终态后按 TTL/上限淘汰；补防回潮测试覆盖释放和淘汰。

**已落地**：
1. `KernelSessionInputStore`、`InMemoryKernelSessionInputStore`、`PersistentKernelSessionInputStore` 增加 `dropSession(sessionId)`，释放 session 输入并重置该 session 的 seq。
2. `KernelBackgroundJobManager` 增加 `dropSession(sessionId)` 与 `pruneTerminalJobs()`，终态 job 按 `terminalJobTtlMs` / `terminalJobLimit` 淘汰；`InMemoryKernelBackgroundJobOutputStore` 同步释放 job/session artifact output。
3. `ChatKernelSessionBridge` 在 drain 完成后 drop input lane 并触发 terminal job pruning；cancel 路径在等待 lane idle 后 drop input 与 background session state。
4. 补测试：`KernelSessionLane.test.ts` 覆盖 in-memory / persistent drop；`KernelBackgroundJobs.test.ts` 覆盖 session lineage drop、artifact output 释放、TTL/上限淘汰；`ChatKernelSessionBridge.test.ts` 覆盖 drain 后 input lane 释放；`KernelSessionLifecycleBoundary.test.ts` 锁定源级 cleanup 契约。

---

## M.【已处理 · P2】`KernelSessionController` 渗入产品 UI 名词

原问题：[controller.ts](https://github.com/VelarOS-AI/VelarOS-Kernel/blob/main/packages/agent-runtime/src/kernel/controller.ts) 的 kernel 控制契约使用 `userActionCardResults`，把 renderer 产品名词带入 kernel。

**验收**：把 `userActionCardResults` 抽象为 UI-neutral 的 `approvalPayload`，保留兼容层；补防回潮测试防止 kernel 契约继续暴露产品 UI 名词。

**已落地**：
1. `KernelControllerApprovalInput` 改为 `approvalPayload?: unknown`，kernel controller contract 不再暴露 renderer `userActionCardResults` 产品 UI 名词。
2. `ChatKernelSessionBridge` 保留兼容层：renderer/execution 侧仍使用现有 `userActionCardResults` 协议，进入 kernel 前映射为 `approvalPayload`，回到 execution 前再映射回旧字段。
3. 补测试：`KernelControllerBoundary.test.ts` 以源码断言锁住 kernel controller 不出现 `userActionCardResults`，并约束兼容映射只能位于 bridge。

---

## 优先级与攻击顺序

| 优先级 | 项 | 类型 | 状态 |
|---|---|---|---|
| P1 | K history 聚合预算截断 | 数据丢失 | 已处理 |
| P1 | J `KernelPermissionPolicy` 生产接线/删除决策 | 权限真相源 | 已处理 |
| P1 | I provider cache quirk 下沉 | provider 边界 | 已处理 |
| P1 | F/G IPC 纵深防御 | Electron 安全边界 | 已处理 |
| P1 | H `ChatContext` 渲染风暴 | renderer 性能边界 | 已处理 |
| 已处理 | B1 + B2 外部浏览器生命周期 | 真实泄漏/僵尸态 | 已补最小闭环与回归测试 |
| 已处理 | C `StreamTurnContextPayload` 析出路由身份 | 防回潮 | 已新增 route identity |
| 已处理 | E `defaultSession` 权限面单一 owner | 双源/隐式协调 | 已新增 permission request gateway |
| 已处理 | D permission 命名澄清 | 文档/命名 | 已改 renderer IPC admission 命名 |
| P0 | A `ElectronBrowserRuntime` 拆分为 driver 多态薄编排 | 结构重构 | 已完成第 1 步，继续小步推进 |
| P2 | L/M 及前端 P2 | 结构债 | L/M 已处理，前端 P2 未在本审计中具名 |

建议按 K → J → I → F/G → H → A → L/M/前端 P2 的顺序推进。B/C/D/E 已经把救火和防回潮项收掉，A 可以基于更清晰的 driver/permission/lifecycle 契约继续把 `ElectronBrowserRuntime` 收敛成薄编排层。

---

## 附：本轮已核验为健康的项（阴性，记录以免重复排查）

沿多条链做了泄漏/双源排查，以下经代码核实**无问题**，是吸收质量好的佐证：

- **SubAgentDispatcher**（1704 行）：`semaphores` / `dispatchCountByExecution` / `cancelledAsyncThreads` 均有 `clearExecution` 清理路径，复合键 `executionKey/threadId` 存删一致（[:1018](../apps/desktop/src/main/agent/SubAgentDispatcher.ts)），非 god class 而是高内聚。
- **BrowserSessionManager 监听器**：13+ 个 `webContents.on` 随 webContents 销毁而释放；`instrumentedElectronSessions` 是 `WeakSet`（[:123](https://github.com/VelarOS-AI/VelarOS-Browser/blob/main/packages/browser-runtime/src/BrowserSessionManager.ts)），无 GC 钉死、无重复注册。
- **DB migrations**：`Migration001~005` 序号连续无缺口无重复。
- **空 catch**：3 处全是注入沙箱 JS 的 `catch(ignore){}` 字符串与 PowerShell 串，非 TS 吞错。
- **`as any` / `@ts-expect-error` 密度**：低，且集中在各包 `cli.ts`（调试入口），主链路干净。
