# Desktop 架构

VelarOS Desktop 是 Electron 桌面应用：用户在「空间」里和 Agent 对话，Agent 的执行（模型调用、ScriptAct 脚本、工具能力）由 VelarOS Platform 的 `@velaros-ai/*` 包负责。Desktop 负责窗口与界面、会话与本地存储、账号与模型配置，并把 Platform 会话接到本机能力（项目文件、命令、长期记忆）。

## 代码布局

```
src/
  main/       主进程，按抽象层分目录（见 src/main/README.md）
  preload/    contextBridge 暴露窄 IPC 桥 window.electron
  renderer/   渲染进程：index.html + src/（React）
  shared/     主进程与渲染进程共用：空间描述、提示能力目录、会话投影、错误约定、全局类型
packages/
  ipc/                 @velaros/ipc：IPC 通道、请求/事件契约、renderer IPC 面、产品聊天协议（protocol/）
  arch-guard-velaros/  本仓维护的架构检查 CLI、引擎与规则
tests/        回归测试，镜像被测代码路径（tests/src/…、tests/scripts/…）
scripts/      构建、检查、开发、发布与 velar-hooks CLI
tsconfig/     四个类型检查分区（node、node-tests、web、web-tests）
resources/    打包资源
```

Platform 与 UI 默认消费 `resources/runtime-snapshot.json` 固定的发布归档：`@velaros-ai/{agent,core,kernel,model,script,velaros}` 由 `../VelarOS-Platform` 维护，`@velaros-ai/ui` 由 `../VelarOS-UI` 维护（仓根就是这个包）。联调可使用本机链接。代码只经包入口导入，不引兄弟仓源码（`check:sibling-sources`）。

## 主线：一次发送

1. **渲染层组请求**：输入区提交后，`useChatExecutionSendMessage` 组装 `ChatSendRequest`（这次提交的一条用户消息与附件、空间与工作区、模型选择与推理力度、执行模式；更早的对话在 Platform 会话里，不随请求重发），经 `Chat_Send` 发给主进程。
2. **主进程受理**：`ChatIpc` → `ChatService.handleSend`（账号授权、会话状态前置）→ `ConversationRuntime.resolve(sessionId).submit(...)`。
3. **打开 Platform 会话**：`ConversationRuntime` 按请求解析模型与沙箱（`ConversationConfiguration`），由 `WorkspaceSession` 用 `@velaros-ai/velaros` 的 `createRuntime` 打开会话。业务代码在随产品固定版本的真实 Node.js 进程里执行，标准库、项目依赖和子进程遵循普通 Node 语义。进程经 `ShellHostRegistry` 继承工作区权限、取消与回收；主会话和默认子任务都使用这一环境。应用专有能力、长期记忆与持久后台任务通过每次执行的宿主目录按需发现，每次调用仍经 Kernel 授权。原生工具模型的上下文维护通过授权材料的数据协议完成，不启动 Node；观察、证据检索及显式脚本维护仍由宿主只读进程口控制文件和网络访问。宿主指令由 `ConversationRules.buildHostInstructions` 生成。
4. **事件回流**：Platform 的运行事件经 `createActEventProjector` 投影成产品消息（脚本卡、子 Agent 线程、回合正文、请求元数据）与运行状态，`ChatStreamBridge` 先写流恢复日志（`StreamRecoveryStore`）再经 `Chat_StreamEvent` 推给窗口；Hook 事件记账包在它外面（`withHookStreamEvents`）。Node 的 stdout/stderr 实时进入脚本卡，结束后的退出状态、输出摘要与完整日志路径随执行回执持久保存，恢复时可以继续查看。

请求审计只保存有界元数据、实际内容指纹、准入计量及已发布帧的引用，完整请求只用于 live 编译、发送与当前运行的前缀内存。Desktop 直接消费 Platform 的 `ActRequestSummary`，直播与读盘使用同一守卫；调试详情保留请求元数据、真实指令来源、模型响应与协议判定，不重建历史请求正文。原始用户、助手、脚本和能力结果仍由各自记录保存，帧与 proof 按真实发布引用关联。执行展示不再携带恒为 Node 的语言字段，普通 Markdown 代码语言不受影响。
5. **渲染层落状态**：`useChatStreamingListen` → `ChatStreamEventApplicator` 写入聊天 store（zustand，唯一写路径），会话界面来自 `@velaros-ai/ui/conversation`；事件按帧由起搏器放出（见 [chat-stream-rendering.md](./chat-stream-rendering.md)）。

产品消息合同与当前分类校验放在 `packages/ipc/src/protocol/types/message.ts`。用户消息在创建时明确标注输入、引导、交互回答或宿主通知；读盘不从引导状态猜分类，缺失或矛盾的分类拒绝载入。助手消息可仅由 role 标识。执行与引导由各自入口投递，产品账本的分类和署名不重复塞入无人读取的执行请求字段。

会话选择以文件夹注册表的明确成员指针为准：启动仅预读当前可见选择，Hook 组级操作与列表共用该选择，成员 id 精确命中。注册表读入先等待已准入的写入；会话索引由保存和删除回调维护，未知 id 不触发全库重扫。运行观察直接读取必接入的 Hook 活动账，不返回虚构的后台任务数量。
6. **交互与中止**：需要确认或回答时 Platform 挂起一条待处理请求，卡片经 `Execution_AnswerInteraction` 回答，自动化输入经 Hook 的 `input` 命令回答；聊天框在等待交互时仍可发送引导，主进程先接纳引导，再跳过当时待处理的卡片。`Chat_Abort` 取消本轮，`Execution_ProvideGuidance` 在运行中追加指引。

同伴调用的来源取消会立即结束自己的等待，并撤销尚未交付或尚未准入的输入；配置与打开会话沿用目标运行的取消信号。Platform 已报告接纳 input 或 steer 后，该事实和后续执行由目标会话持有，不因来源的迟到取消改写成未接纳。账号与窗口租约仍独立校验，关闭继续等待真实执行收尾；同目标的并发 ask 各自持有和释放等待边。

7. **持久化**：渲染层在一轮结束与退出前交付完整会话快照（`Chat_SaveSessionState`），主进程 `ChatStateStore` 统一保存消息、载荷与子线程，最后发布唯一 manifest；folder 元数据由 `ChatFolderRegistryStore` 独占（格式见 [chat-session-persistence.md](./chat-session-persistence.md)）。Platform 会话自己的状态由 `ConversationSessionStore` 管。

渲染侧的对话与成员变换由 `chatFolderState.ts` 持有，选中关系由 `chatSessionSelection.pure.ts` 查询；`chatSessionPersistence.ts` 只负责磁盘协议的恢复与序列化。保存策略和消息载荷助手由调用方直接从所属模块导入。

聊天配置只保存供应商与模型选择；服务凭据和地址只保存在系统供应商配置，环境变量和目录默认值由该配置的解析入口处理。渲染侧预检直接读取系统配置，执行选择不携带凭据，由 Platform 解析同一份运行配置并检查可用性；Desktop 保留产品目录与精确模型选择规则。聊天选择在供应商目录就绪后恢复；目录中不存在的供应商明确报错，不替换成其他供应商，也不从旧聊天配置回读凭据。

账号失效处理在共享存储的跨进程写锁内核对凭据后再清除。同一账号和登录会话的凭据续期保留执行租约；共享存储换号或建立新的登录会话时，先推进本实例的账号代次、撤销旧执行租约、清空展示并等待能力回收，旧请求返回状态变更错误，新请求取得当前授权快照后再开放能力。共享会话已退出时同步关闭本实例并返回认证错误。旧代次的迟到响应及后来的共享登录不会自动复活旧执行租约。

托管模型从账户快照的 `managedModels` 列表读取显式授权，未配置服务时为空。实验功能的展示使用快照中的功能开关。渲染层直接使用 IPC 的账户、功能与反馈数据合同，只持有自身的交互状态和端口。

## 空间

空间描述的唯一来源是 `src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`：绑定形态、工具作用域、记忆作用域与每轮的空间契约。

身份登记、校验和注销使用该注册表的同一份键集。持久会话必须声明当前已注册空间，退役或缺失身份直接报错。浏览器设备模式使用 Platform 视口合同的 `mobile` 字段，未指定即桌面；视口尺寸只决定页面显示范围。

工作区任务环境由同一描述表的 `environment` 声明，基础 Node/npm 与领域任务提示词分开。注册工作区可以贡献自己的提示词、默认能力及启动快捷入口；Feature 产品装配器通过 `spaceRegistry.register` 接入。主会话和 worker 共用工作区环境，详见 [工作区任务环境](./workspace-environments.md)。

| 空间              | 绑定   | 说明                                                                                                                                                    |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 系统（system）    | 无     | 处理本机事务；命令在会话的系统工作区里跑，舞台是只读文件查看器。                                                                                        |
| 项目（project）   | 项目根 | 在根内读写、运行命令；舞台是文件树 + 查看器（含 Office 预览）+ Git 状态。                                                                               |
| 浏览器（browser） | 站点   | 舞台是内嵌 webview（或外部 Chrome）；模型经 `velaros:browser`、`velaros:devtools`、`velaros:cdp` 操作界面上同一张页面，产物落在按站点分格的站点工作区。 |

会话按 folder 组织：侧栏一行是一个对话（folder），folder 里每个成员会话对应一个工作区。

当前对话只由显式选择决定。未选中对话或其中已无可见成员时，界面显示未落盘的欢迎页占位会话；默认发送在同一占位会话上实体化，不隐式选取其他对话。成员选择失效时只在已选对话内恢复。

项目文件标签支持编辑与保存，沿用原始编码和换行。保存核对打开时的磁盘哈希，外部修改不会静默覆盖草稿；监听目录变化会刷新文件树和未修改的标签，已修改的标签提示冲突。截断内容和历史改动快照只读。编辑器实例不随内容刷新重建，保留光标、滚动位置与撤销记录。

项目根概览只包含路径、活动标记与存在性。添加根可以只登记，选择根始终激活；恢复会补登记缺少的根，主进程已有有效活动根时保留当前选择，未绑定时再恢复持久选择。

`velaros:console` 将现有命令台提供给模型：开发服务器可在任务完成后继续运行，在后台任务页查看或停止；删除会话和退出应用仍回收进程。能力绑定宿主会话，不能用模型输入伪造其他会话身份。进程停止的回执等待异步依赖清理完成。

后台任务的登记和真实退出由 Platform 宿主观察回执交付，Desktop 直接订阅，不维护轮询中的运行副本。控制请求被接受不代表退出；进程及管道收尾确认后才释放控制台订阅和能力租约、发布退出通知。清理失败保留宿主事实并允许重试。Windows 管道中断也由 Platform 处理受管进程树，Desktop 不按依赖版本补写终止逻辑。

模型常驻说明包含 Node 环境、默认 npm 包、工作目录、执行协议与宿主能力目录入口。命令使用 Execa，计算和文件处理使用 Node 标准库；浏览器、应用命令台、跨会话协作和界面交付等能力的类型说明按需从 `VELAROS_HOST_DIR` 读取，客户端使用目录中的包名直接 import。项目内核只在项目空间启用；浏览器携带的工作目录用于产物与命令路径。修改项目源码、配置和文档时优先使用 `velaros:project`，以获得冲突保护、撤回和本轮改动记录；这是软性建议，不强制所有写入走事务。写入口为 `commit({changes})`。唯一片段直接给原文和新文；全文编辑使用 `node:fs/promises` 一次读取的字节基线和计算结果。相关文件一次提交，核对此次写入使用回执或 `inspect`，只有需要磁盘最新状态时才重读。本轮改动卡按事务和提交/撤回去重，大调用正文被裁剪时使用 Runtime 单独记录的提交事实。格式化、代码生成、批量重构等更适合现有工具链的操作可直接使用 Node 或命令，不为补记录重复写入；直接写入不计入本轮改动卡。此指引同时用于主会话与工作区内的子任务，不改变权限、事务统计边界及运行收尾后展示改动卡的时序。

Node 的每轮输入显示当前任务、有效材料、失败和后台工作；空观察区、空笔记以及内部统计由宿主保存。宿主目录里的同名 `.d.ts` 与 `.mjs` 分别提供正式类型合同和普通 ES 模块客户端，文件名由模块身份确定。

Feature 是统一安装、管理和聊天选择的能力单元，内部区分产品要求、Skill 操作知识、代码模块和 npm 依赖，见 [Feature 能力系统](features.md)。设置页只有「能力」入口；聊天框选择保存固定代次并附加本次任务要求，未选择的能力按 implicit 策略发现。普通 Markdown 和 Codex Skill 在导入边界转换，正文与资源保留。Platform 的 `createSkillSession` 继续作为底层依赖与租约适配，每次 Node 执行使用启动时的固定快照。执行目录列出 npm 包、内部说明入口及宿主能力；正文按需读取，新包从下一次程序直接 import。

Skill 能力由自包含 TypeScript 声明生成合同，入口代码在受控 Node 子进程运行，每次调用经过 Kernel 并重新检查当前安装代次与授权。主聊天每轮按名称、安装代次和能力授权取得固定环境，项目与日常工作区默认 Skill 集为空；项目事务与代码查询由宿主按项目根提供，浏览器工作区在内部默认加载内置 browser，不写入聊天框的显式选择；默认与手动选择按名称合并，同一个 Skill 只保留一份。升级后重新选择新版本，卸载或升级立即阻止旧代次后续能力调用。本轮执行及其后台任务结束后释放租约并回收旧版本；设置页导入默认允许依赖安装脚本，底层 API 可显式控制。

browser Skill 可在日常、项目和浏览器工作区使用。日常与项目会话加载后，由宿主为该会话提供外部浏览器标签页：优先连接可用的 Chrome，已有 Chrome 需要允许远程调试并接受连接；不可连接时按独立配置启动浏览器，不承诺复用用户登录态。浏览器工作区内部默认加载 browser，操作界面内的当前页面。浏览器、开发者工具和 CDP 共用当前会话的页面绑定，工作区身份与项目根保持各自的用途。

模型通过 `velaros:features` 查询规范、能力状态、静态校验、安装管理与按需加载。产品仅由 FeatureService 接入，工作区装配时将本轮能力选择转换为底层依赖与租约选择；不再单独接入旧 Skill 注册表或暴露 `velaros:skills`。管理写入接入宿主确认，新安装或升级代次从下一轮进入发现目录。扩展模块通过声明的 sdkCapabilities 使用 `velaros:host` 调用系统接口；每次派生调用沿用父身份、模式和取消，重新经过 Kernel，禁止只读工具转发写入。Platform 的标准 Skill 安装器负责复制 `file:` 依赖，首次安装与锁文件恢复均可随不可变环境发布；Desktop 直接消费该安装器。

Desktop 的 JavaScript 执行统一使用随产品提供的 Node 运行 ESM。内部工具调用协议配置持久化为 `system.advancedRuntime.toolProtocol`：`auto` 跟随 Platform 评测默认，`tools` 选择原生 JSON，`text` 选择自定义文本协议；每次发送读取最新配置并传入 `createRuntime({ protocol: { transport } })`。两种入口共用执行、观察、原文绑定、异步调度与显式完成逻辑。默认 npm 仅保留 Execa、@vscode/ripgrep、globby 与 diff，文件及 JSON 使用 Node 标准库；其余非必要预装库已删除，实际需要的工作区或模块自行提供依赖。TypeScript、ts-morph 和 Prettier 由 JsTs 按需提供，版本与文档从当前运行目录发现。每个程序创建独立进程，execution 宿主统一管理审批、取消和进程树回收。自定义包按当前会话授权生成，按需导入；普通 Node 的标准库、npm 依赖和文件模块由原生解析器处理。观察及脚本维护通过只读进程口执行，额外访问范围仅包括本次输出文件与会话桥。原生工具模型默认使用 list/read/submit 材料协议整理上下文，仍校验读取授权、材料送达、资源预算和原子发布；Windows 不可用的只读进程隔离不会因此放宽。

Node 程序及其子进程使用本机访问权限。Node 内部的文件和子进程操作不形成逐条 Kernel 调用；宿主能力桥仍逐次授权。进程成功退出只证明程序正常结束，任务正确性须由实际产物与验证结果确认。

项目任务由主执行交付并报告实际检查。Context 完成前核对未决执行、必需材料与源版本，宿主收尾记录和任务状态同次 CAS 发布；不另行生成复核报告或 `verified` 状态。

## 主进程

分层与依赖方向由 `check:main-runtime-boundary` 检查：`bootstrap`（启动与对象图装配，`bootstrap/assembly/Composition.ts` 是组合根）、`application`（`runtime/` 执行协调、`state/` 状态与持久化所有者、`services/` 服务流程）、`domain`（`types/`、`rules/`，不依赖上层）、`adapters`（`ipc/`、`hooks/`、`windows/`）、`infrastructure`（`storage/`、`native/`、`HttpClient.ts`、`StandardNodeRuntime.ts`）、`utils`（无状态纯函数）。

主要服务：配置（`ConfigService`，`config/settings.json`）、账号与设备（`CloudAccountService`、`AccountRuntime`）、模型（`@velaros-ai/model` 运行时 + `ModelService`）、主聊天（`ConversationRuntime`、`ChatService`）、长期记忆（`MemoryService`）、后台任务与命令台（`ShellHostRegistry`）、项目文件与 Git 状态（`ProjectFileBrowser`、`ProjectGitStatusReader`、`WorkspaceRootService`）、本轮改动（`ConversationRunChanges`）、浏览器（`BrowserService`、`BrowserUserScriptService`）、附件、更新（`DesktopUpdateService`）、Hook（`VelarHookRuntime`、本机 HTTP 端点、命令网关）。

## 长期记忆

长期记忆由 Desktop 后台提取，主模型按需召回。现有记忆开关同时控制增量收集与后台启动；持久待办、退避重试、会话摘要和删除屏障由宿主维护，详见 [自动记忆](./memory.md)。

## 模型上下文容量

Desktop 主任务不配置累计模型调用数或 token 额度，worker 通过 `budget: false` 明确不限累计用量；Platform 不再维护每小时模型配额。用量按请求身份统计与结算，搜索和上下文整理继续使用各自显式的有限资源预算。模型实际输入输出容量、并发调度、操作权限、取消和执行超时仍按各自合同执行。

`ConversationConfiguration` 优先使用模型解析器给出的容量。未知模型从 1,000,000 token 的试探预算开始，扣除输出预留和安全余量；主运行时的工作窗口跟随这份输入容量。`ConversationModelDriver` 复用 Platform 的编码、错误分类与有界恢复，仅在上下文超限时更新 `ConversationContextCapacity`：服务商明确给出最大容量时按它收紧，否则从被拒请求的估算附近下调 10%，由 Platform 重新整理并发送。

容量反馈按会话与模型连接配置保存在有界内存缓存里，后续提交复用；模型、端点、凭据或元数据改变后重新解析，进程重启后重新学习。仪表盘显示最近一次服务商报告的输入用量，开始发送、执行及交互恢复期间保留，收到新用量后更新。容量未经确认时显示试探预算说明，标记随用量事件和会话快照保存。

## IPC

- 通道定义在 `packages/ipc/src/channels.ts`，请求/事件契约在 `contracts.ts`，渲染层可见面在 `rendererIpcContract.ts`；产品聊天协议在 `protocol/`。
- 主进程适配器是 `src/main/adapters/ipc/*Ipc.ts`，只在 `bootstrap/ipc.ts` 统一注册；请求参数的 zod schema 写在 `adapters/ipc/*RequestSchemas.ts` 或各领域规则文件（`*IpcRequestArgSchemas`），由 `adapters/ipc/requestSchemas.ts` 汇总校验。
- 每条 renderer request 通道必须分级：高危通道要有参数 schema 并经可信 sender 门（`senderPolicy.ts`），低危通道带理由登记在 `scripts/checks/ipcRiskClassification.lowrisk.json`（`check:ipc-risk`）。

## 渲染层

- 入口 `main.tsx` → `RootRuntime`（路由、配置、账号、i18n）→ `StartupSequence` → `App`（侧栏、顶栏、页面路由）。页面是静态页表（`pages/registry`）：对话、后台任务、归档、个人、用量、设置。路由与导航共用页面表，页面 id 决定导航，当前成员的 space 决定工作区，不另设会话类型轴。
- 目录：`components/`（通用与业务组件）、`features/`（chat、project、browser、memory、codeViewer、onboarding、shell…）、`hooks/`（聊天运行时与 store、设置、工作区）、`runtime/`（账号、价格、会话投影、会话渲染槽）、`styles/`、`utils/`、`i18n/`、`ipc.ts`（renderer IPC facade，所有调用经 `rendererIpc`）。
- 设置页是静态的 tab → 分区表：系统、权限、AI 模型、记忆、能力。Feature 变更统一广播，刷新能力页、权限声明和聊天候选列表。
- 构建期 CSP 注入在 `electron.vite.config.ts`；Vite 陈旧 chunk 的自愈见 [renderer-stale-chunk-selfheal.md](./renderer-stale-chunk-selfheal.md)，widget 的沙箱预览见 [html-artifacts.md](./html-artifacts.md)。

系统配置由 Main 的 ConfigService/ConfigStore 负责校验、初始化和规范化，Config_Set 返回实际写入的快照。渲染侧按 system/browser 分域串行提交意图，只发布 Main 确认的值；读取失败时提供重试，未知配置不得提交局部覆盖。

## 数据根

当前数据格式代际为 4，只接纳同代际标记；不同代际保留原字节并拒绝启动，不读取旧格式或自动迁移，使用新数据目录重新开始。开发版在仓库 `.velaros/data`，正式版在 Electron 的 userData（可用 `VELAROS_DATA_ROOT` 覆盖）。根下有 `config/`（设置）、`logs/`、`electron/`（Electron 自身数据）、`features/`（启停与授权代次）、`skills/`（复用的安装索引、包版本、环境、租约与 npm 缓存）、`plugins/`（发行归档下载与回收）与 `storage/`：`chat/`（`folders.json` 与以完整身份哈希分隔的会话目录）、`long-term-memory/`（一个作用域一个目录的 Markdown 记忆）、`platform/`（Platform 会话状态）等。Platform 数据跟随当前数据根隔离和回收，不读取或迁移旧的 AppData 共享命名空间。

## 构建

`electron.vite.config.ts` 一处定义三路构建：主进程原生 ESM（`build/electron/main/index.mjs`）、preload CommonJS（`build/electron/preload/index.js`）、渲染进程（React + Tailwind v4 + CSS Modules）。打包与发布见 [release.md](./release.md)。

标准 Node 由平台对应的 npm 二进制包锁定为 24.22.0，并解包到 `app.asar.unpacked`。`StandardNodeRuntime` 从包入口解析可执行文件；发布门核对文件存在及执行权限。默认 npm 环境按 Script 的实际安装版本和生产依赖闭包复制到 `resources/node-runtime`，由宿主通过 `packageDirectory` 注入，让独立 Node 从普通文件系统加载依赖。相同资源目录携带固定版本 npm CLI，供 Skill 安装器使用；用户包与应用资源分别存储。构建时保留许可证、README 和类型声明，去除开发实现源码与 source map，并生成文件哈希清单；发布门核对清单并实际运行全部默认包、ripgrep 二进制和 npm，包含跨文件符号重命名、TypeScript 标准库诊断与 TSX 格式化。Electron 保持 `RunAsNode` 关闭；真实 ASAR 回归在空 PATH 下验证应用自带 Node、默认 npm 环境、Skill 安装与重开环境、卸载后拒绝旧调用和宿主发现链路。

## 当前状态

- 已接回当前 Platform：主聊天（ScriptAct）、项目文件与 Git 状态、本轮改动卡（只看不回推）、命令台与后台任务、长期记忆、路径打开与定位、Office 文件预览、浏览器。
- Feature 统一产品入口、安装与选择；内部 Skill 提供操作知识。旧插件作为发行来源适配，当前分发目录提供 MarkItDown；官方可视化能力复用 widget 展示链路。

## 工作区与能力组合

工作区由宿主绑定资源。项目工作区直接获得项目事务和代码查询；Browser、JsTs、Office、ComputerUse 与 Widget 随产品提供，出现在 Feature 目录；设置卡片统一显示英文 PascalCase 标题、版本与用途，并标记“官方”。选择后的要求只交给模型，不在卡片展开。聊天框「+」展示用户本次选择的能力，工作区默认项在内部装配。JS/TS 项目可由模型按需加载 jsts，也可在「+」预选，获得固定版本的 typescript、ts-morph、prettier、jsonc-parser、@ast-grep/napi 和 @playwright/test。

统一 Skill 租约同时决定 npm 依赖与所声明的宿主能力，普通 Node 包保留原始 API。项目只读语言查询按语言 Skill 贡献装配。通用图片能力由宿主直接提供；项目空间使用项目路径约束，系统与浏览器空间使用会话本机端口。宿主按当前项目根或浏览器会话绑定能力，缺失资源时明确失败。每轮冻结版本与授权，后台进程结束前租约保护依赖。内置 Skill 由产品更新管理，用户安装包按原有导入、升级、删除流程管理。

发行资源在 node-runtime 的基础 npm 目录与 skills/<id> 的专项依赖目录分别保存，保持 README 与类型声明；Node 原生依赖解析继续优先使用工作区包。

## 本轮改动卡

项目会话由 `ConversationRunChanges` 读取本轮授权会话与子会话的事务追踪，只汇总受控提交及撤回；不扫描工作树、不创建 Git 影子 index 或检查点，也不把同目录其它会话与直接文件写入归入本轮。每轮记录调用身份边界，运行完成后由独立 worker 异步读取该边界后的原运行回执并整理补丁；不阻塞终态与下一轮。结果按原 `runId` 补入页面并进入流恢复日志，删除会话及应用退出时取消和释放后台采集。

文件清单、补丁与总字符数有界；追踪不完整时明确记录缺口。`conversation-run-changes` 在终态后异步交给渲染层，消息的 `runChanges` 驱动回答末尾的改动卡。

逐文件增删行数从完整事务独立记录，不依赖模型回执中的差量正文是否截断。追踪摘要仍保留这些统计；旧记录缺少统计且补丁不可用时显示未知，补丁省略时展开保留相应说明。

改动卡仅列可审核文本；图片、媒体、Office/PDF 等资源在清单限额与补丁读取前排除，不影响文件区中的产物。历史消息使用相同规则过滤显示与审核条目，已排除的资源不计入显示数量与增删行数。


## 能力分发与内置功能

Computer Use、Office 与可视化随 Desktop 提供，可以按需加载或在聊天中选择。说明通过 `velaros:features.load({id})` 查询，内部并发重复加载合并为一份。Office 使用 `velaros:office-documents` 提供 Word、PowerPoint、Excel 创建与预览以及 PDF 读取和编辑。

MarkItDown 发行归档仍以 `plugin.json`、`skills/`、`resources/` 交付，下载核对版本、平台、长度、SHA-256、路径和清单。导入器将内部说明及资源整体转换为一个 Feature，再由统一环境安装器原子发布。停用、卸载和升级立即撤销后续调用，重新启用使用新的授权代次。

运行文件按不可变 generation 保留，前台与后台任务持有租约期间不回收。升级前的实例仍持有环境，或无法确认其状态时保留旧归档。所有来源的导入、安装、启停与卸载由 FeatureService 统一持有。

Desktop「设置 → 权限」统一显示 Computer Use 所需的屏幕录制和辅助功能权限，以及启用 Feature 声明的权限。读取状态不会触发系统授权，用户点击按钮后打开对应系统设置，返回窗口时刷新状态。MarkItDown 的运行资源仅从当前启用 Feature 的安装根解析。

## 聊天执行进度

界面阶段来自执行事件：准备上下文、请求模型、思考、执行、等待回答、检查结果、生成回复，以及完成、停止、失败终态。历史思考标题不能覆盖新的执行阶段。

脚本卡以真实执行回执收尾。异步脚本跨入下一模型回合后，仍定时刷新原回合的追踪；结束或取消后停止计时。等待交互卡支持主聊天框继续引导，卡片本身按回答、跳过或失效显示。表单与选择题输入框的回车复用当前卡片的下一题或发送动作，输入法选字、组合键与重复按键不触发提交。

## 产品使用统计

产品改进数据按同意状态与登录身份分层：未登录只发送基础使用时长，登录且同意后记录当前 ScriptAct 追踪的数字指标；具体字段、去重与口径见 [产品使用指标](./product-analytics.md)。

本轮代码简化的范围、保留理由和验证边界见[简化排查记录](cleanup-audit.md)。
