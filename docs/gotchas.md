# AI 踩坑记录

> 状态：现行防回归手册。这里只保留已经复现、根因明确、仍可能回归的问题。
> 一次性审计和已完成实施计划见 [archive/readme.md](./archive/readme.md)，产品与技术阶段演进见 [history.md](./history.md)。

记录新坑时必须写清“现象 / 根因 / 解决 / 防回归”。只有症状、没有 owner 和证据的条目不进入本文。

> 由 AI 自主维护。每次遇到运行时报错、类型错误、工具限制等非直觉问题时，在此记录，避免重复犯错。
> `rules.md`、`service-rules.md`、`renderer-rules.md` 只写规范，这里只记录已经发生并修复过的坑。

---

## 聊天流状态

### 等待确认卡片不能被迟到的 live 事件恢复成 running
- **现象**：模型通过 `tool_space replace` 请求需要用户确认的能力页后，界面长时间停在“思考中”或工具运行态，看不到确认卡片；触发热更新或重新挂载后，确认卡片又突然出现。
- **关键判断**：热更新不是修复手段，也不是根因。它只是触发 stream snapshot recovery，把主进程已记录但 UI 当前没正确展示的等待确认事件重新回放了一次。
- **根因**：solo 模式进入 `awaiting-confirmation` / `awaiting-input` 时会把 session `isStreaming` 置为 false。后续如果还有迟到的 reasoning/text delta 或非终态 stream event，`useChatStreaming` 的 live 路径会因为发现 session 不在 streaming 而调用 recovered streaming，把 runtime 状态恢复成 `running`，从而盖掉等待确认卡片。
- **错误排查方向**：不要先按滚动问题、HMR 缺失、后台 session 缓存回放或 team progress 事件覆盖来修。那些现象可能让卡片“后来出现”，但不能解释 active solo session 为什么从等待确认回到 running。
- **解决**：renderer live stream 消费路径必须把 `awaiting-confirmation` / `awaiting-input` 视为阻塞交互态。处于阻塞交互态时，迟到 delta 可以继续落到文本缓冲，事件可以正常 apply，但不能触发 `markSessionRecoveredStreaming`。
- **防回归**：`chatRuntimeLifecycle.test.ts` 覆盖等待交互状态识别；修改 stream recovery、live event routing、确认卡片或 session streaming 标记时，要人工冒烟一次能力确认卡片，确认不需要依赖热更新或重新挂载才显示。

---

## Tailwind

### `@apply` 不支持带命名修饰符的 class
- **现象**：`@apply group/msg` 导致 vite 构建报错 `Cannot apply unknown utility class 'group/msg'`
- **根因**：Tailwind v4 的 `@apply` 不解析带 `/` 命名的 group（`group/msg`、`peer/foo`）
- **解决**：需要命名 group 时，在 TSX 的 `className` 里直接写，不要放进 CSS Module 的 `@apply`

### `@apply` 不支持关系型修饰符 `peer` / `group`
- **现象**：`@apply peer` 报错 `Cannot apply unknown utility class 'peer'`
- **根因**：Tailwind v4 的 `@apply` 不支持 `peer`、`group` 这类关系型 class
- **解决**：在 TSX 的 `className` 里用 `StyleUtils.cn(styles.root, 'peer')` 直接追加

---

## ai SDK (Vercel AI SDK)

### v6 与 v4 的破坏性变更
- **`CoreMessage` 已不存在**，改用 `ModelMessage`（从 `'ai'` 导入）
- **`tool()` 的 schema 参数**：v4 用 `parameters: z.object({...})`，v6 用 `inputSchema: zodSchema(z.object({...}))` 并需 `import { zodSchema } from 'ai'`
- **`tool()` 的 execute 参数**：v6 的 `execute` 直接接收 `input` 对象（类型需手动标注），不再自动解构
- **`maxSteps` 已移除**，改用 `stopWhen: stepCountIs(N)`（需 `import { stepCountIs } from 'ai'`）
- **`onChunk` 里 `text-delta` 的字段**：v6 是 `chunk.text`（不是 `chunk.textDelta` 也不是 `chunk.delta`）
- **`tool-result` chunk 的结果字段**：v6 是 `output`（不是 `result`）

### 多 provider 聊天与记忆向量不是同一层能力
- **现象**：Claude / Gemini 已经能正常聊天，但 memory 的向量索引和向量召回不一定可用
- **根因**：当前聊天 runtime 已支持 `@ai-sdk/anthropic`、`@ai-sdk/google` 和多种 HTTP 模型服务；但 embedding 是单独能力，不是每个 provider 都兼容 `/embeddings`
- **当前处理**：`EmbeddingService` 使用独立的 embedding provider/model；Settings 里的 Auto 保持为可见选项，并按当前供应商填入一个固定的向量模型。注入式 provider 的默认向量模型及锁定策略由脚本 manifest 提供。向量按 `provider + model + dimensions` profile 隔离保存；切换模型只切 active profile，不删除、不重建、不回填旧数据，启动也不会自动补建。检索只看当前 profile，切回旧 profile 后复用原向量。
- **兜底**：如果显式指定了不兼容的 provider 或 model，写入仍会退化成 `partial`，检索仍会自动退回文本检索，不会阻塞主聊天链路
- **结论**：多 provider 的稳定性要分别验证聊天和 embedding 两条链路；不能误以为“模型能聊 = 向量索引也都通”

### Tool schema 顶层不要用 `z.union`
- **现象**：注入式 provider 走 Bedrock / Anthropic Messages 流式请求时，HTTP 和 SSE 都成功，但模型不输出任何文本、reasoning 或 tool call；日志只看到 `stream-start` / `response-metadata`，没有明确错误。
- **根因**：`global_search` 的工具 schema 被改成顶层 `z.union([...])` 后，转换出的 LLM tool `input_schema` 很可能是顶层 `anyOf`。Anthropic / Bedrock 工具输入 schema 对顶层 object 更敏感，bridge 没有把 schema 错误正常冒泡，而是返回了空流。
- **解决**：所有暴露给模型的工具 schema 顶层保持 `z.object(...)`；条件必填、互斥等约束用 `.superRefine(...)` 表达，不要用顶层 union / discriminated union。
- **防回归**：`ToolInputBounds.test.ts` 里检查所有 bundled tool 的 schema 都是顶层 `z.ZodObject`，避免类似问题再次悄悄进入运行时。

### 模型历史里不能重复 replay 同一个 `toolCallId`
- **现象**：用户在长工具链任务后继续请求，注入式 provider / Anthropic Bedrock 流式请求没有明确 validation error，但返回空响应；界面只看到“模型返回了空响应”。同一任务重新导出调试上下文后，发现修复前第 1 轮 assistant 里有 72 个 `tool-call`，但唯一 `toolCallId` 只有 36 个；紧随其后的 tool 消息也有 72 个 `tool-result`，唯一 `toolCallId` 同样只有 36 个。
- **重点：这不是上下文窗口超限。** 当时请求体约 `149,709 chars`，运行模型窗口是 `1,000,000`；修复后后续轮次达到约 `155,228 chars` 仍能正常输出。压缩算法没有触发“超出”是合理的，真正问题是 tool-use 历史结构非法。
- **重点：同一个 provider tool-use 历史里，`tool-call` / `tool-result` 必须按 id 唯一且配对。** 同一条 assistant 历史里重复出现相同 `toolCallId`，再重复 replay 对应 result，可能让 Anthropic / Bedrock bridge 进入“HTTP/SSE 成功但无内容”的空流状态，而不是返回清晰错误。
- **根因**：流式工具事件或会话恢复路径把同一轮 assistant 文本、tool call 和 tool result 重复写入了会话历史；生成大文件只是放大了请求体和复现概率，不是 HTML / 文件内容本身不支持。
- **解决**：
  - 写入端：当前用户轮次内重复收到同一个 `tool-start` 时不再追加第二个工具块。
  - 序列化端：`serializeMessages` / `ChatMessageHelper` 在发给模型前折叠重复文本序列，并按 `toolCallId` 去重工具调用和工具结果。
  - 历史清洗端：`sanitizeHistory` / `sanitizeModelHistoryForProvider` 对旧 session 中已经污染的重复 assistant/tool 内容做兜底清洗。
  - 发送前：`assertValidModelHistoryForProvider` 对最终发给 provider 的历史做本地硬校验；如果仍有重复 id、孤儿 result 或缺失 result，直接抛 `VALIDATION`，不发送请求。
- **排查方法**：下载调试面板里的“模型上下文”，重点统计每轮 assistant 的 `tool-call` 总数、唯一 `toolCallId` 数、tool 消息里的 `tool-result` 总数和唯一 id 数。若总数大于唯一数，优先按历史污染处理，不要先归因到 provider 限流或上下文超限。
- **防回归**：相关测试覆盖 `serializeMessages` 去重、`ChatMessageHelper.toModelMessages` 去重、`AgentHistoryHelper.sanitizeHistory` 清理旧历史、发送前本地校验，以及重复 `tool-start` 不追加重复块。

---

## CSS Module 路径

### `styles/**` 子目录的 `@reference` 路径
- **现象**：`Can't resolve '../index.css'` 构建报错
- **根因**：CSS Modules 已按 `components`、`features`、`pages`、`ui` 分目录归档，`@reference` 必须按文件深度回到 `apps/desktop/src/renderer/src/index.css`
- **解决**：移动样式文件时同步更新首行 `@reference`，例如 `styles/ui/*.module.css` 用 `../../index.css`，`styles/components/chat/conversation/*.module.css` 用 `../../../../index.css`

---

## Radix UI

### 不要把 `PopoverTrigger` 和手动状态流混用
- **现象**：Popover 菜单项再打开 Dialog 时，关闭弹窗后焦点/关闭状态偶发异常；反复表现为“关了又开”“关闭后状态不对”或 trigger 已卸载导致的焦点回收问题
- **根因**：`PopoverTrigger` 会参与 Radix 的点击、焦点和 outside-interaction 流程；业务代码同时 `setOpen(false)`、打开另一个浮层，尤其 PopoverContent 卸载时，很容易和 Radix 的内部状态流抢时序
- **解决**：项目已移除并禁止 `@radix-ui/react-popover`。需要浮层时统一使用本地 `Popover` / `AnchoredPopover`；业务组件不要直接引 Radix Popover，也不要重新引入 `PopoverTrigger`
- **Anchor 结构要稳定**：照聊天框加号的结构做成 `PopoverAnchor asChild -> span anchor -> button`。不要让业务 button 本身直接成为 anchor；anchor/outside 判断要落在稳定 wrapper 上，button 只负责交互事件
- **继续打开 Dialog 时**：先关闭 Popover，`onCloseAutoFocus` 里 `preventDefault()`，再用 `requestAnimationFrame` 打开 Dialog，避免 Popover 关闭回焦和 Dialog 打开聚焦在同一轮事件里抢时序
- **参考**：聊天框加号菜单和 Git 分支菜单都走这个模式

---

## TypeScript / React

### React 19 的 `useRef` 返回类型含 `null`
- **现象**：`useRef<T>(null)` 返回 `RefObject<T | null>`，赋给 `RefObject<T>` 类型报错
- **根因**：React 19 收紧了 `useRef` 的类型定义，null 初始值的 ref 类型显式包含 `null`
- **解决**：函数签名和变量类型统一写 `RefObject<T | null>`，不要写 `RefObject<T>`

### `better-sqlite3` 依然不会自动推断业务行类型
- **现象**：`prepare().all()` / `prepare().get()` 明明 SQL 字段和 interface 对得上，TypeScript 仍不能自动推出业务 row 类型
- **根因**：`better-sqlite3` 的 statement 虽然比 `node:sqlite` 更稳定，但不会从 SQL 本身推导出仓储层的业务结构
- **解决**：仓储层继续在边界处做一次显式收窄；动态数据库边界可以直接使用 `any` 承接，再收窄到业务 row 类型，不要把数据库库层的宽类型继续传到业务代码

### 原型扩展机制已整体处决（历史坑，现已无从触发）
- **现象（历史）**：在 `scripts/*.mjs` 里调用 `.unique()`、`.isEmpty` 之类的原型扩展会直接报错
- **根因（历史）**：这些扩展只在主进程/渲染进程显式 `import '@shared/extensions'` 后生效，独立脚本没有加载
- **现状**：`apps/desktop/src/shared/extensions.ts` 与 `@velaros-ai/core/extensions` **均已不存在**
  （全局原型污染入口按 kernel-contract §11 处决清单拔除）。运行时原语一律具名 import 自
  `@velaros-ai/core`；`types/velaros-globals.d.ts` 只剩纯类型别名。守门脚本仍旧只用原生 JS 写法
  （门：`check:scripts`）。

### `@lancedb/lancedb` 需要显式安装 `apache-arrow`
- **现象**：只装 `@lancedb/lancedb` 时，类型检查或运行时容易遇到 Arrow 相关类型/依赖问题
- **根因**：`@lancedb/lancedb` 当前把 `apache-arrow` 声明成 peer dependency，不会总是跟着主包一起落到项目依赖里
- **解决**：项目依赖里显式安装兼容版本的 `apache-arrow`，并在接入时优先用 LanceDB 自己的 `Connection / Table / vectorSearch` API，不要自己猜内部类型

### `PRAGMA journal_mode = WAL` 不能放在 migration 事务里
- **现象**：应用启动时抛出 `cannot change into wal mode from within a transaction`
- **根因**：`MigrationManager` 会用 `BEGIN / COMMIT` 包 migration，而 `journal_mode = WAL` 属于连接级配置，SQLite 不允许在事务内切换
- **解决**：把 `journal_mode`、`synchronous`、`temp_store` 这类连接配置放到 `DatabaseManager` 建连后立刻执行；migration SQL 里只保留 schema 变更

### `better-sqlite3` 是原生模块，要留意 Electron ABI
- **现象**：依赖安装能成功，但切 Electron 版本后运行时可能出现 native binding 相关报错
- **根因**：`better-sqlite3` 不是纯 JS 包，底层要加载 `.node` 原生模块，Electron/Node ABI 变化时需要匹配
- **解决**：升级 Electron 后优先重新安装依赖并验证一次 Electron 运行时加载；不要只看 `node` 环境下的 `require()` 是否成功

### 主进程不会自动读取项目根目录 `.env`
- **现象**：`.env` 里已经写了 `OPENAI_API_KEY`，但聊天运行时仍提示 API Key 未配置
- **根因**：主进程代码虽然会回退读取 `process.env[ENV_NAME]`，但如果启动链里没有显式加载 `.env`，这些值不会自动进入 `process.env`
- **解决**：在主进程入口最早位置显式加载 `dotenv/config`；环境变量回退只对“设置页里 API Key 为空”的情况生效

### macOS 上偶发 `os error 35 / fork failed / EAGAIN`
- **现象**：Codex、Vite、TypeScript 或 Electron 在本地开发过程中突然无法再启动任何新进程，连 `ps`、`tsc`、`vite build` 都可能失败
- **根因**：通常不是单个业务逻辑死循环，而是系统进程资源被打满。当前机器上最常见的组合是：
  - WebStorm 的 `tailwindcss-language-server`
  - 它派生出的多条 `oxide-helper.js`
  - `tsserver / typingsInstaller / prettier`
  - 再叠加本仓库的 `vite / electron / esbuild / tsc`
- **解决**：
  - 先运行 `bun run scripts:run cleanup:tailwind --dry-run` 看当前 WebStorm Tailwind 目标进程
  - 先用 `bun run scripts:run cleanup:tailwind` 清理当前 WebStorm Tailwind 残留进程
  - 如果 WebStorm Tailwind 进程会反复刷出来，用 `bun run scripts:run watch:tailwind` 持续监控并自动清理
  - WebStorm Tailwind 进程风暴的完整原因、配置和治理方式见 [webstorm-tailwind-process-storm.md](./webstorm-tailwind-process-storm.md)
  - 如果连脚本都起不来，再考虑手动结束 IDE 语言服务或直接重启机器

---

## Agent 行为

### 模型反复验证、迟迟不结束任务（工具噪声焦虑）

- **现象**：Agent 在 coding 任务中表现出"焦虑"行为——每次 edit 后立即跑 `typecheck`/`lint`，同一轮改动被验证三到四次，用 `git diff` 或 `read_file` 反复确认已成功的写入，任务逻辑上已完成但模型迟迟不结束。
- **根因**：系统同时存在五个互相叠加的焦虑信号：
  1. **`postToolCodingReminder` 注入时机错误**：`QueryLoop` 在每次 edit 完成后立即注入 reminder，而不是等到模型停止调用工具时（收尾轮）才注入。`SoloStreamLoop` 已经是正确的（只在 `!hasToolUse` 时注入），但子 agent 的 `QueryLoop` 逻辑是反的，导致每次 edit 额外触发一轮 LLM 调用。
  2. **`devEnvironmentContext` 每轮自动注入 system prompt**：`PromptStateBuilder` 每轮都调用 `summarizeCurrentDevEnvironment` 并注入开发环境摘要（活跃项目、git 状态、端口、后台任务、最近失败命令、运行时风险），单条看都有用，叠在一起相当于每轮都在说"环境有变量，去检查"。
  3. **reminder 附加环境摘要**：所有 reminder（验证失败、edit 后提醒）都会经过 `augmentReminderWithDevEnvironment` 追加环境摘要块，进一步放大"需要检查"的信号。
  4. **`projectExecutionWorkflow` 含"推荐验证入口"**：每轮注入 system prompt，模型把它理解为"随时可以跑"，而不是"收尾才跑"。
  5. **验证命令描述为"可能的验证顺序"**：措辞暗示随时验证，而不是"完成后运行一次即可收尾"的明确终止条件。
- **解决**：
  - `QueryLoop` 翻转 reminder 注入逻辑：现在统一走 `tickLoopReminders({ mode: 'sub-agent', phase, toolContext, autoVerificationMode })`，`phase: 'after-tool'` 只注入验证失败的紧急提醒，`phase: 'finishing'`（收尾轮）才注入完整 postEdit / verification-remind 提醒。`autoVerificationMode` 必须透传，否则 'remind' 模式下专属的 verification-remind 提醒会静默命不中。
  - `PromptStateBuilder` 停止自动拉取 devEnvironment，`devEnvironmentContext` 和 `projectExecutionWorkflow` 固定返回 `null`。模型需要时主动调 `summarize_current_dev_environment` / `get_project_info`。
  - `augmentReminderWithDevEnvironment` 改为 no-op，删除所有相关死代码（cache、`getCachedDevEnvironmentSummary`、`buildDevEnvironmentReminderBlock`）。
  - `CodingMemoryContext` 的 `validationCommands` 从"可能的验证顺序"改为"任务验收标准：完成实现后运行一次以下命令，通过即可收尾"，在语义上明确这是终止条件而不是中途建议。
  - 删除 13 个冗余或焦虑驱动型工具（`fuzzy_patch`、`apply_patch`、`suggest_verification`、`list_changed_files` 等），所有写入类工具 description 末尾加信任声明"返回 `changed: true` 即确认写入完成，无需再次验证"。
- **核心原则**：
  - 有用的信息是模型主动要来的，噪声是系统主动推过去的。
  - 工具返回成功状态即信任，description 显式写明无需验证。
  - 验证是任务的终止条件（收尾跑一次），不是中间步骤（每次 edit 后验证）。
  - reminder 只在收尾轮（`!hasToolUse`）注入，验证失败的紧急提醒除外。
- **防回归**：
  - `QueryLoop` 的 reminder 路径有 `QueryLoop.test.ts`（如有）覆盖；手动冒烟时观察 coding 任务是否在每次 edit 后还触发额外验证轮。
  - `AutoVerification.test.ts` 覆盖 remind/block/urgent 分支。
  - `RuntimeReminderScheduler.test.ts` 覆盖 reminder 路由矩阵；任何动 runtime reminder 调度的改动必须先跑这个文件。
  - 新增 reminder 类机制时必须确认只在收尾轮注入；新增向 system prompt 注入的上下文时问自己"这是每轮需要的，还是模型主动要时才需要"。
  - 新增写入类工具时在 description 末尾加信任声明。

### 用户取消后 verification 命令还在烧

- **现象**：用户在模型停下来的瞬间点了取消，但 turn 收尾的 auto-verification 还会继续跑 `typecheck`/`test` 等命令，CPU/磁盘吃满到那条命令自然结束。
- **根因**：`runAutomaticVerification` 与 `WorkspaceVerificationService.runVerificationPlan` 历史上没有把 `abortSignal` 串到命令进程执行核心。
- **当前行为**：
  - 入口短路：`runAutomaticVerification` 检查 `args.toolContext.abortSignal?.aborted`，已取消则不发起 plan。
  - 命令间提前退出：`WorkspaceVerificationService.runVerificationPlan(options, abortSignal)` 在每条命令之间 re-check，剩余命令跳过、`stoppedEarly = true`。
  - 正在跑的 foreground process 会收到 abort：`CommandProcessRunner.runForeground` 先发 `SIGTERM`，进程仍未退出时再发 `SIGKILL`。
- **防回归**：新增任何"会跑用户命令"的 helper 时一定要顺手把 abort signal 接好；只接到 helper 入口、不接到底层 spawn 是半截活。

### `ToolRegistry` override → 卸载 → restore 字节估算固化

- **现象**：某 plugin 用 override 注册同名工具后又卸载，restore 回原始工具，但 `estimateToolsSerializedChars` 报告的工具体积仍是 plugin 工具的体积，不是原工具的。
- **根因**：`restoreLatestOverriddenTool` 直接 `registry.set(...)`，跳过 `register()`，因此跳过了 `schemaSerializedCharsCache.delete(name)`。`unregisterProvider` 同样的问题。
- **修复**：`unregisterProvider` 删除条目时显式清缓存；`restoreLatestOverriddenTool` 写完新条目后再清一次。两点联手保证 cache 永远只对应当前注册的工具。
- **防回归**：所有"绕过 `register()` 直接动 `this.registry`"的入口都必须配套 `schemaSerializedCharsCache.delete(name)`。

---

## 历史测试基础设施

### `bun test` 曾静默加载 stale `dist/`，绕过 src 改动

- **现象**：改完 `packages/agent/src/...` 后 typecheck / `bun run dev` 都正常生效，运行时也确认行为已变；但 `bun test` 跑出来的"行为锁"完全不感知改动——某个明知会失败的硬期断言（如 `assert.equal(getRetryDelayMs(1), 3000)` 在指数退避+jitter 后理应失败）依然 pass。
- **根因**：`@velaros-ai/agent` 在 workspace 内通过 `node_modules/@velaros-ai/agent` 这个 symlink 暴露给消费者，bun 解析这个模块名时走 `package.json` 的 `main: "./dist/index.js"`。若根 `tsconfig.json` 的 `paths` **没有**为该包挂 alias 到 `packages/<pkg>/src/index.ts`，bun:test 就回退到 `dist/`——而 dist 通常不会随 src 改动重建（gitignored、只在 `bun run --cwd packages/<pkg> build` 时刷新）。结果是 typecheck 看 src（来自 `tsconfig.node.json` 自有 paths）、Electron build 看 src（来自 `electron.vite.config.ts` 的 `resolve.alias`），唯独 bun:test 看 dist。三方语义不对齐却没有任何报错。
- **错误排查方向**：不要先按"测试用例本身写错了"、"`assert` 行为有特殊语义"或"bun:test 缺陷"来排。先确认 bun 实际加载的是哪一份代码。
- **解决**：根 `tsconfig.json` 的 `paths` 必须为每个 workspace 包都加 alias 指向其 `src/index.ts`；当前验证以 `bun run typecheck` 和 `bun run scripts:run check:architecture` 为主。
- **冒烟办法**：写一个最小测试 `import * as Mod from '@velaros/<pkg>'` 后 `console.log('keys:', Object.keys(Mod).length, 'has X:', Mod.X !== undefined)`，X 是你刚加的新导出名。如果 `has X: false` 就说明 bun 在跑 dist。
- **防回归**：新增 workspace 包时同步 alias；任何"测试通过但行为可疑"的报告，先验证 bun 加载源是否对。
