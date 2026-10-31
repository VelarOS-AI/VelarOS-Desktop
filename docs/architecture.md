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
4. **事件回流**：Platform 的运行事件经 `createActEventProjector` 投影成产品消息（脚本卡、子 Agent 线程、回合正文、封存请求）与运行状态，`ChatStreamBridge` 先写流恢复日志（`StreamRecoveryStore`）再经 `Chat_StreamEvent` 推给窗口；Hook 事件记账包在它外面（`withHookStreamEvents`）。Node 的 stdout/stderr 实时进入脚本卡，结束后的退出状态、输出摘要与完整日志路径随执行回执持久保存，恢复时可以继续查看。
5. **渲染层落状态**：`useChatStreamingListen` → `ChatStreamEventApplicator` 写入聊天 store（zustand，唯一写路径），会话界面来自 `@velaros-ai/ui/conversation`；事件按帧由起搏器放出（见 [chat-stream-rendering.md](./chat-stream-rendering.md)）。
6. **交互与中止**：需要确认或回答时 Platform 挂起一条待处理请求，卡片经 `Execution_AnswerInteraction` 回答，自动化输入经 Hook 的 `input` 命令回答；聊天框在等待交互时仍可发送引导，主进程先接纳引导，再跳过当时待处理的卡片。`Chat_Abort` 取消本轮，`Execution_ProvideGuidance` 在运行中追加指引。
7. **持久化**：渲染层在一轮结束与退出前保存会话（`Chat_SaveSessionState`），主进程 `ChatStateStore` / `ChatPayloadStore` / `ChatFolderRegistryStore` 落盘（格式见 [chat-session-persistence.md](./chat-session-persistence.md)）；Platform 会话自己的状态由 `ConversationSessionStore` 管。

账号失效处理在共享存储的跨进程写锁内核对凭据后再清除。同一账号和登录会话的凭据续期保留执行租约；共享存储换号或建立新的登录会话时，先推进本实例的账号代次、撤销旧执行租约、清空展示并等待能力回收，旧请求返回状态变更错误，新请求取得当前授权快照后再开放能力。共享会话已退出时同步关闭本实例并返回认证错误。旧代次的迟到响应及后来的共享登录不会自动复活旧执行租约。

## 空间

空间描述的唯一来源是 `src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`：绑定形态、工具作用域、记忆作用域与每轮的空间契约。

| 空间              | 绑定   | 说明                                                                                                                                                    |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 系统（system）    | 无     | 处理本机事务；命令在会话的系统工作区里跑，舞台是只读文件查看器。                                                                                        |
| 项目（project）   | 项目根 | 在根内读写、运行命令；舞台是文件树 + 查看器（含 Office 预览）+ Git 状态。                                                                               |
| 浏览器（browser） | 站点   | 舞台是内嵌 webview（或外部 Chrome）；模型经 `velaros:browser`、`velaros:devtools`、`velaros:cdp` 操作界面上同一张页面，产物落在按站点分格的站点工作区。 |

会话按 folder 组织：侧栏一行是一个对话（folder），folder 里每个成员会话对应一个工作区。

项目文件标签支持编辑与保存，沿用原始编码和换行。保存核对打开时的磁盘哈希，外部修改不会静默覆盖草稿；监听目录变化会刷新文件树和未修改的标签，已修改的标签提示冲突。截断内容和历史改动快照只读。编辑器实例不随内容刷新重建，保留光标、滚动位置与撤销记录。

`velaros:console` 将现有命令台提供给模型：开发服务器可在任务完成后继续运行，在后台任务页查看或停止；删除会话和退出应用仍回收进程。能力绑定宿主会话，不能用模型输入伪造其他会话身份。进程停止的回执等待异步依赖清理完成。

模型常驻说明包含 Node 环境、默认 npm 包、工作目录、执行协议与宿主能力目录入口。命令使用 Execa，计算和文件处理使用 Node 标准库；浏览器、应用命令台、跨会话协作和界面交付等能力的类型说明按需从 `VELAROS_HOST_DIR` 读取，客户端使用目录中的包名直接 import。项目内核只在项目空间启用；浏览器携带的工作目录用于产物与命令路径。需要项目事务、冲突保护或撤回时，一次 `edit` 直接接收路径和改动。Platform 支持 `write.expectedText` 复用 Node 已读原文，`null` 只允许新建，无需额外 `read/select`。片段替换使用 `replace.oldText`；结构定位仍可按需使用 `select/patch`。

Node 的每轮输入显示当前任务、有效材料、失败和后台工作；空观察区、空笔记以及内部统计由宿主保存。宿主目录里的同名 `.d.ts` 与 `.mjs` 分别提供正式类型合同和普通 ES 模块客户端，文件名由模块身份确定。

Skill 可提供 `SKILL.md`、标准 npm 包和声明的宿主模块。独立 Skill 在设置页管理；插件内部 Skill 随完整插件安装并自动注册。模型可按需发现、加载全部已安装 Skill，聊天框「+」只指定预加载项。Platform 的 `createSkillSession` 合并工作区默认项与显式选择，按需装配后续依赖；每次 Node 执行使用启动时的固定快照。执行目录的 `index.json` 列出当前 `packages`、可发现的 `skills` 与宿主 `capabilities`；说明正文只在需要时读取，新加载的标准 npm 包在下一次程序中直接 import。标准包也列出实际版本、原包目录、package.json 和 README 入口。

Skill 能力由自包含 TypeScript 声明生成合同，入口代码在受控 Node 子进程运行，每次调用经过 Kernel 并重新检查当前安装代次与授权。主聊天每轮按名称、安装代次和能力授权取得固定环境，项目与日常工作区默认 Skill 集为空；项目事务与代码查询由宿主按项目根提供，浏览器工作区在内部默认加载内置 browser，不写入聊天框的显式选择；默认与手动选择按名称合并，同一个 Skill 只保留一份。升级后重新选择新版本，卸载或升级立即阻止旧代次后续能力调用。本轮执行及其后台任务结束后释放租约并回收旧版本；安装脚本默认关闭，可在安装时显式开启。

browser Skill 可在日常、项目和浏览器工作区使用。日常与项目会话加载后，由宿主为该会话提供外部浏览器标签页：优先连接可用的 Chrome，已有 Chrome 需要允许远程调试并接受连接；不可连接时按独立配置启动浏览器，不承诺复用用户登录态。浏览器工作区内部默认加载 browser，操作界面内的当前页面。浏览器、开发者工具和 CDP 共用当前会话的页面绑定，工作区身份与项目根保持各自的用途。

模型通过 `velaros:skills` 按需查询规范、校验包、管理安装库、加载已安装说明，无须用户先勾选。安装、卸载等写操作仍接入宿主确认；新安装或升级的代次在下一轮进入发现目录。Desktop 为 npm 安装器启用 `install-links`，将 `file:` 依赖复制到安装环境，避免暂存目录发布为固定代次后链接失效。

Desktop 的 JavaScript 执行统一使用随产品提供的 Node 运行 ESM。内部工具调用协议配置持久化为 `system.advancedRuntime.toolProtocol`：`auto` 跟随 Platform 评测默认，`tools` 选择原生 JSON，`text` 选择自定义文本协议；每次发送读取最新配置并传入 `createRuntime({ protocol: { transport } })`。两种入口共用执行、观察、原文绑定、异步调度与显式完成逻辑。默认预装 Execa、@vscode/ripgrep、globby、diff、yaml、fs-extra、ts-morph、TypeScript、Prettier、Cheerio、csv-parse、csv-stringify、lodash-es、date-fns、p-limit、JSZip 与 Zod，直接使用标准 import；版本与文档按需从运行目录发现。每个程序创建独立进程，execution 宿主统一管理审批、取消和进程树回收。自定义包按当前会话授权生成，按需导入；普通 Node 的标准库、npm 依赖和文件模块由原生解析器处理。观察及脚本维护通过只读进程口执行，额外访问范围仅包括本次输出文件与会话桥。原生工具模型默认使用 list/read/submit 材料协议整理上下文，仍校验读取授权、材料送达、资源预算和原子发布；Windows 不可用的只读进程隔离不会因此放宽。

Node 程序及其子进程使用本机访问权限。Node 内部的文件和子进程操作不形成逐条 Kernel 调用；宿主能力桥仍逐次授权。进程成功退出只证明程序正常结束，任务正确性须由实际产物与验证结果确认。

项目任务通过 `system.advancedRuntime.completionPolicy` 选择完成策略，默认 `standard`：主执行交付并报告实际检查，缺少领域验收证明时保持 `verified: false`。设置页可选择 `model-review`，在交付前增加独立模型复核；每次任务运行读取当前设置，已打开和恢复的会话使用同一配置链。待结束执行、必需证据、失效视图及显式领域验收继续使用 Context 硬门禁。复核基础设施故障以失败终态保留原因和未知检查项，真实用户交互使用等待状态。

独立完成复核由宿主读取工作区内稳定的普通文件，绑定全量内容哈希、授权与读取代次。内联正文保留完整 UTF-8（含 NUL 等控制字符）并通过 JSON 编码传输；超过内联预算的文件按块计算全部字节的 SHA-256，以明确标记的字节数和哈希元数据交给模型。分配正文空间前，先为后续每个文件保留正文或元数据所需的最小空间，避免一个文件耗尽全部预算。元数据证明存在与字节完整性，内容判断须结合完整验证源码、真实执行回执及匹配当前文件的输入哈希。正文解码失败、元数据也无法装入预算、路径越界或读取期间变化保留核查缺口。单个身份定位或父目录检查失败保留同批次其他可读材料，缺口按身份返回，整批指纹仍保持未知；路径与授权边界保持有效。复核使用模型实际输入窗口，同时受共享请求预算、原文、内联材料与输出上限约束。

## 主进程

分层与依赖方向由 `check:main-runtime-boundary` 检查：`bootstrap`（启动与对象图装配，`bootstrap/assembly/Composition.ts` 是组合根）、`application`（`runtime/` 执行协调、`state/` 状态与持久化所有者、`services/` 服务流程）、`domain`（`types/`、`rules/`，不依赖上层）、`adapters`（`ipc/`、`hooks/`、`windows/`）、`infrastructure`（`storage/`、`native/`、`HttpClient.ts`、`StandardNodeRuntime.ts`）、`utils`（无状态纯函数）。

主要服务：配置（`ConfigService`，`config/settings.json`）、账号与设备（`CloudAccountService`、`AccountRuntime`）、模型（`@velaros-ai/model` 运行时 + `ModelService`）、主聊天（`ConversationRuntime`、`ChatService`）、长期记忆（`MemoryService`）、后台任务与命令台（`ShellHostRegistry`）、项目文件与 Git 状态（`ProjectFileBrowser`、`ProjectGitStatusReader`、`WorkspaceRootService`）、本轮改动（`ConversationRunChanges`、`ProjectRunCheckpoints`）、浏览器（`BrowserService`、`BrowserUserScriptService`）、附件、更新（`DesktopUpdateService`）、Hook（`VelarHookRuntime`、本机 HTTP 端点、命令网关）。

## 长期记忆

长期记忆由 Desktop 后台提取，主模型按需召回。现有记忆开关同时控制增量收集与后台启动；持久待办、退避重试、会话摘要和删除屏障由宿主维护，详见 [自动记忆](./memory.md)。

## 模型上下文容量

Desktop 通过 Platform 的公开配置取消本地模型用量额度：主任务、worker 子任务和上下文整理不设累计 token、调用次数或回合数额度，主任务与支线共享的每小时 token 额度及累计子任务数量额度同样取消。公开合同要求有限正整数，统一使用 `Number.MAX_SAFE_INTEGER` 表示不限；已有会话再次打开时使用当前配置，无须清空历史用量。用量统计照常保留，模型实际输入输出容量、并发调度、操作权限、取消和执行超时仍按各自合同执行。

`ConversationConfiguration` 优先使用模型解析器给出的容量。未知模型从 1,000,000 token 的试探预算开始，扣除输出预留和安全余量；主运行时的工作窗口跟随这份输入容量。`ConversationModelDriver` 复用 Platform 的编码、错误分类与有界恢复，仅在上下文超限时更新 `ConversationContextCapacity`：服务商明确给出最大容量时按它收紧，否则从被拒请求的估算附近下调 10%，由 Platform 重新整理并发送。

容量反馈按会话与模型连接配置保存在有界内存缓存里，后续提交复用；模型、端点、凭据或元数据改变后重新解析，进程重启后重新学习。仪表盘显示最近一次服务商报告的输入用量，开始发送、执行及交互恢复期间保留，收到新用量后更新。容量未经确认时显示试探预算说明，标记随用量事件和会话快照保存。

## IPC

- 通道定义在 `packages/ipc/src/channels.ts`，请求/事件契约在 `contracts.ts`，渲染层可见面在 `rendererIpcContract.ts`；产品聊天协议在 `protocol/`。
- 主进程适配器是 `src/main/adapters/ipc/*Ipc.ts`，只在 `bootstrap/ipc.ts` 统一注册；请求参数的 zod schema 写在 `adapters/ipc/*RequestSchemas.ts` 或各领域规则文件（`*IpcRequestArgSchemas`），由 `adapters/ipc/requestSchemas.ts` 汇总校验。
- 每条 renderer request 通道必须分级：高危通道要有参数 schema 并经可信 sender 门（`senderPolicy.ts`），低危通道带理由登记在 `scripts/checks/ipcRiskClassification.lowrisk.json`（`check:ipc-risk`）。

## 渲染层

- 入口 `main.tsx` → `RootRuntime`（路由、配置、账号、i18n）→ `StartupSequence` → `App`（侧栏、顶栏、页面路由）。页面是静态页表（`pages/registry`）：对话、后台任务、归档、个人、用量、设置。
- 目录：`components/`（通用与业务组件）、`features/`（chat、project、browser、memory、codeViewer、onboarding、shell…）、`hooks/`（聊天运行时与 store、设置、工作区）、`runtime/`（账号、价格、会话投影、会话渲染槽）、`styles/`、`utils/`、`i18n/`、`ipc.ts`（renderer IPC facade，所有调用经 `rendererIpc`）。
- 设置页是静态的 tab → 分区表：系统、权限、AI 模型、记忆、Skill 与插件。Skill 变更广播会直接刷新已打开的设置页与聊天候选列表。
- 构建期 CSP 注入在 `electron.vite.config.ts`；Vite 陈旧 chunk 的自愈见 [renderer-stale-chunk-selfheal.md](./renderer-stale-chunk-selfheal.md)，widget 的沙箱预览见 [html-artifacts.md](./html-artifacts.md)。

## 数据根

开发版在仓库 `.velaros/data`，正式版在 Electron 的 userData（可用 `VELAROS_DATA_ROOT` 覆盖）。根下有 `config/`（设置）、`logs/`、`electron/`（Electron 自身数据）、`skills/`（安装索引、包版本、环境、租约与 npm 缓存）、`plugins/`（完整插件索引与不可变安装代次）与 `storage/`：`chat/`（`folders.json` 与各会话目录）、`long-term-memory/`（一个作用域一个目录的 Markdown 记忆）等。Platform 会话状态在 appData 的 `VelarOS/platform/<数据根哈希>` 下。

## 构建

`electron.vite.config.ts` 一处定义三路构建：主进程原生 ESM（`build/electron/main/index.mjs`）、preload CommonJS（`build/electron/preload/index.js`）、渲染进程（React + Tailwind v4 + CSS Modules）。打包与发布见 [release.md](./release.md)。

标准 Node 由平台对应的 npm 二进制包锁定为 24.22.0，并解包到 `app.asar.unpacked`。`StandardNodeRuntime` 从包入口解析可执行文件；发布门核对文件存在及执行权限。默认 npm 环境按 Script 的实际安装版本和生产依赖闭包复制到 `resources/node-runtime`，由宿主通过 `packageDirectory` 注入，让独立 Node 从普通文件系统加载依赖。相同资源目录携带固定版本 npm CLI，供 Skill 安装器使用；用户包与应用资源分别存储。构建时保留许可证、README 和类型声明，去除开发实现源码与 source map，并生成文件哈希清单；发布门核对清单并实际运行全部默认包、ripgrep 二进制和 npm，包含跨文件符号重命名、TypeScript 标准库诊断与 TSX 格式化。Electron 保持 `RunAsNode` 关闭；真实 ASAR 回归在空 PATH 下验证应用自带 Node、默认 npm 环境、Skill 安装与重开环境、卸载后拒绝旧调用和宿主发现链路。

## 当前状态

- 已接回当前 Platform：主聊天（ScriptAct）、项目文件与 Git 状态、本轮改动卡（只看不回推）、命令台与后台任务、长期记忆、路径打开与定位、Office 文件预览、浏览器。
- Skill 提供有限能力与按需使用说明；插件作为完整安装单元交付外部能力及其内部 Skill。插件市场当前提供 MarkItDown。

## 工作区与 Skill 组合

工作区由宿主绑定资源。项目工作区直接获得项目事务和代码查询；browser、jsts、Office 与 Computer Use 随产品提供，出现在 Skill 目录；设置页显示名称、版本与简介，并在标题右侧标记“官方”。聊天框「+」只展示用户显式选择的预加载项，工作区默认项在内部装配。JS/TS 项目可由模型按需加载 jsts，也可在「+」预选，获得固定版本的 ts-morph、prettier、jsonc-parser、@ast-grep/napi 和 @playwright/test。

统一 Skill 租约同时决定 npm 依赖与所声明的宿主能力，普通 Node 包保留原始 API。项目只读语言查询按语言 Skill 贡献装配。通用图片能力由宿主直接提供；项目空间使用项目路径约束，系统与浏览器空间使用会话本机端口。宿主按当前项目根或浏览器会话绑定能力，缺失资源时明确失败。每轮冻结版本与授权，后台进程结束前租约保护依赖。内置 Skill 由产品更新管理，用户安装包按原有导入、升级、删除流程管理。

发行资源在 node-runtime 的基础 npm 目录与 skills/<id> 的专项依赖目录分别保存，保持 README 与类型声明；Node 原生依赖解析继续优先使用工作区包。

## 本轮改动卡

项目会话由 `ConversationRunChanges` 和 `ProjectRunCheckpoints` 在运行前记录工作树，收尾时比较真实改动。检查点使用会话自己的影子 index 与一次性 `refs/velaros/run-changes/` 引用；用户的 index、HEAD 和分支保持原样。

普通项目目录同样记录改动：Git 对象库放在会话存档的 `run-change-repositories/` 下，通过独立工作树与影子 index 比较文件，不在项目中创建 `.git`。运行中用户初始化 Git 也不会切换这一轮的比较基线。私有仓库遵守项目 `.gitignore`，另排除 Git 元数据、`node_modules` 和 `.velaros`。

检查范围限制在绑定的项目根并遵守 `.gitignore`。文件清单、补丁和执行时间有界；无法取得检查点时明确保留缺口。比较结束后释放引用，`conversation-run-changes` 在终态前交给渲染层，消息的 `runChanges` 驱动回答末尾的改动卡。

改动卡仅列可审核文本；图片、媒体、Office/PDF 等资源在清单限额与补丁读取前排除，不影响文件区中的产物。历史消息使用相同规则过滤显示与审核条目，已排除的资源不计入显示数量与增删行数。


## 插件与内置能力

Computer Use 和 Office 随 Desktop 提供，模型按任务需要加载，也可在聊天的 Skill 选择器里指定使用。完整说明通过 `velaros:skills.load` 查询，多个相关 Skill 可在程序中用 `Promise.all` 一起读取，并发重复加载合并为一份。Office 使用 `velaros:office-documents`，提供 Word、PowerPoint、Excel 的创建与预览以及 PDF 读取和编辑。

MarkItDown 插件以 `plugin.json`、`skills/`、`resources/` 为同一完整安装包。市场安装核对目标版本、平台、长度、SHA-256、归档路径与清单，完成内部 Skill 和资源验证后原子发布索引。安装完成即可在聊天里选择它的 Skill，授权 `velaros:markitdown`。停用或卸载立即移出 Skill 目录，旧会话在后续调用时重新核对授权。再次启用使用新的 activation，旧授权不会复活。

插件文件按不可变 generation 保留，未被当前索引引用的代次在下次应用启动、会话创建前回收；本次进程的在途执行和后台任务可以完成对既有文件的读取。安装和卸载由插件市场统一持有。独立导入 Skill 使用原有管理流程。

Desktop「设置 → 权限」统一显示 Computer Use 所需的屏幕录制和辅助功能权限，以及启用插件声明的权限。读取状态不会触发系统授权，用户点击按钮后打开对应系统设置，返回窗口时刷新状态。MarkItDown 的运行资源仅从当前启用插件的安装根解析。

## 聊天执行进度

界面阶段来自执行事件：准备上下文、请求模型、思考、执行、等待回答、检查结果、生成回复，以及完成、停止、失败终态。历史思考标题不能覆盖新的执行阶段。任务每小时模型预算等待通过 phase 的 modelWait 携带原因和预计重试时间，单独显示，不当成网络重连；后续阶段或停止会清除等待信息。

脚本卡以真实执行回执收尾。异步脚本跨入下一模型回合后，仍定时刷新原回合的追踪；结束或取消后停止计时。等待交互卡支持主聊天框继续引导，卡片本身按回答、跳过或失效显示。表单与选择题输入框的回车复用当前卡片的下一题或发送动作，输入法选字、组合键与重复按键不触发提交。

## 产品使用统计

产品改进数据按同意状态与登录身份分层：未登录只发送基础使用时长，登录且同意后记录当前 ScriptAct 追踪的数字指标；具体字段、去重与口径见 [产品使用指标](./product-analytics.md)。
