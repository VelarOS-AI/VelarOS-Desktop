# Desktop 架构

VelarOS Desktop 的人才库提供分类简历和独立人员创建，团队页面展示已创建成员。会话与工作台正在按 [统一会话方案](engineering/unified-conversation-plan.md) 收敛；现有执行仍共用会话存储与执行内核。Desktop 持有产品组织与存储，Platform 提供执行内核和领域能力，UI 提供受控展示组件。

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

Platform 与 UI 的依赖身份由 `resources/runtime-snapshot.json` 固定。Platform 的公开消费包是基础 `@velaros-ai/velaros` 与领域扩展 `@velaros-ai/capabilities`；Desktop 从公开子入口显式装配存储、模型、Node 执行环境、宿主和能力模块，不导入兄弟仓源码或私有实现。`@velaros-ai/ui` 只持有通用组件及其交互，不管理 Person、团队、产品 store 或 IPC。联调与发布来源遵循 [开发约定](./development.md)。

## 主线：一次发送

1. **渲染层组请求**：输入区提交后，`useChatExecutionSendMessage` 组装 `ChatSendRequest`，显式携带执行身份：普通工作区的 `personId` 为 `null`，人员会话为 UUID，以及本次用户消息与附件、资源空间、模型选择、推理力度和执行模式，经 `Chat_Send` 发给主进程。更早的对话保留在各自 Platform 会话中；会话携带用户选择的能力快照，装配时与人员默认能力引用合并。
2. **主进程受理**：`ChatIpc` → `ChatService.handleSend` → `ConversationRuntime.resolve(sessionId).submit(...)`，核验 VelarOS Cloud 账号租约、可选 Person 归属和固定会话绑定后，解析模型与资源配置。Team 任务由 `TeamService` 登记规范会话及派发引用，`TeamExecutionService` 持久化输入后进入同一提交入口，不经过 renderer 转发执行。
3. **打开 Platform 会话**：`WorkspaceSession` 挂载可用的能力合同；`ConversationContexts` 为每个主任务与子任务独立装配人员、默认能力引用、Skill 会话、Node 环境和资源上下文。旧工作区与人员工具列表不再决定挂载范围。默认引用直接载入能力正文，未引用的能力仍可按需加载。现有人员列表生成子任务档案，匿名 worker 不继承主人员的身份与记忆。`PersonContext` 按当前任务预取当前人员的相关记忆；读取失败跳过，记忆正文保持有界。`PersonMemoryModule`、Feature 加载与后台命令按真实执行会话解析归属，写入来源使用真实会话。项目语言查询同样使用当前执行会话的依赖环境；浏览器系统接口为主任务保留内部页面，为子任务按真实执行会话分配独立外部页面，子任务上下文关闭时回收自身页面与能力租约。每次宿主能力调用仍经过 Kernel；原生工具模型的上下文维护采用授权材料协议，不为其创建执行进程。
4. **事件回流**：Platform 的运行事件投影成产品消息和状态，`ChatStreamBridge` 先写流恢复日志，再经 `Chat_StreamEvent` 推给窗口；Hook 事件由 `withHookStreamEvents` 记录。Node 输出、退出状态与真实执行回执随运行记录保存。

请求审计只保存有界元数据、实际内容指纹、准入计量及已发布帧的引用，完整请求只用于 live 编译、发送与当前运行的前缀内存。Desktop 直接消费 Platform 的 `ActRequestSummary`，直播与读盘使用同一守卫；调试详情保留请求元数据、真实指令来源、模型响应与协议判定，不重建历史请求正文。原始用户、助手、脚本和能力结果仍由各自记录保存，帧与 proof 按真实发布引用关联。执行展示不再携带恒为 Node 的语言字段，普通 Markdown 代码语言不受影响。
5. **渲染层落状态**：`useChatStreamingListen` → `ChatStreamEventApplicator` 写入聊天 store（zustand，唯一写路径），会话界面来自 `@velaros-ai/ui/conversation`；事件按帧由起搏器放出（见 [chat-stream-rendering.md](./chat-stream-rendering.md)）。

产品消息合同与当前分类校验放在 `packages/ipc/src/protocol/types/message.ts`。用户消息在创建时明确标注输入、引导、交互回答或宿主通知；读盘不从引导状态猜分类，缺失或矛盾的分类拒绝载入。助手消息可仅由 role 标识。执行与引导由各自入口投递，产品账本的分类和署名不重复塞入无人读取的执行请求字段。

Manual 会话组选择以 folder 注册表的明确成员指针为准。Team 的成员、任务与工作会话描述由主进程 TeamStore 独立登记，不创建伪造的 folder。既有 Hook 同组协作仍用于已登记的 Manual 会话；Leader 通过 `velaros:team` 招募人员和派发任务。

6. **交互与中止**：需要确认或回答时 Platform 挂起一条待处理请求，卡片经 `Execution_AnswerInteraction` 回答，自动化输入经 Hook 的 `input` 命令回答；聊天框在等待交互时仍可发送引导，主进程先接纳引导，再跳过当时待处理的卡片。`Chat_Abort` 取消本轮，`Execution_ProvideGuidance` 在运行中追加指引。

同伴调用的来源取消会立即结束自己的等待，并撤销尚未交付或尚未准入的输入；配置与打开会话沿用目标运行的取消信号。Platform 已报告接纳 input 或 steer 后，该事实和后续执行由目标会话持有，不因来源的迟到取消改写成未接纳。账号与窗口租约仍独立校验，关闭继续等待真实执行收尾；同目标的并发 ask 各自持有和释放等待边。

7. **持久化**：渲染层在一轮结束与退出前交付完整会话快照（`Chat_SaveSessionState`），主进程 `ChatStateStore` 统一保存消息、载荷与子线程，最后发布唯一 manifest；folder 元数据由 `ChatFolderRegistryStore` 独占（格式见 [chat-session-persistence.md](./chat-session-persistence.md)）。发起执行前等待同一保存队列提交最新可见消息，使换人交接读取到完整产品记录。

`ConversationSessionStore` 的 `conversation.json` 保存稳定产品会话、账号、固定执行目录和当前 `contextId`。每个上下文分别持有人员、执行绑定及私有 Platform 存储目录；连续使用同一人员及执行依赖复用当前上下文，切换人员或依赖时创建新上下文。返回先前人员同样创建新上下文，通过 `ConversationHandoffService` 从产品历史分页生成可见正文与产物资料，不读取内部思考、工具结果、笔记或其他人员记忆。项目事务等资源归产品会话，在换人后继续保留。子任务在自己的 ContextStorage 中固定人员归属，重启后也不能通过改档案续用另一人的内部上下文。

渲染侧的对话与成员变换由 `chatFolderState.ts` 持有，选中关系由 `chatSessionSelection.pure.ts` 查询；`chatSessionPersistence.ts` 只负责磁盘协议的恢复与序列化。保存策略和消息载荷助手由调用方直接从所属模块导入。

聊天配置只保存供应商与模型选择；服务凭据和地址只保存在系统供应商配置，环境变量和目录默认值由该配置的解析入口处理。渲染侧预检直接读取系统配置，执行选择不携带凭据，由 Platform 解析同一份运行配置并检查可用性；Desktop 保留产品目录与精确模型选择规则。聊天选择在供应商目录就绪后恢复；目录中不存在的供应商明确报错，不替换成其他供应商，也不从旧聊天配置回读凭据。

账号失效处理在共享存储的跨进程写锁内核对凭据后再清除。同一账号和登录会话的凭据续期保留执行租约；共享存储换号或建立新的登录会话时，先推进本实例的账号代次、撤销旧执行租约、清空展示并等待能力回收，旧请求返回状态变更错误，新请求取得当前授权快照后再开放能力。共享会话已退出时同步关闭本实例并返回认证错误。旧代次的迟到响应及后来的共享登录不会自动复活旧执行租约。

托管模型从账户快照的 `managedModels` 列表读取显式授权，未配置服务时为空。实验功能的展示使用快照中的功能开关。渲染层直接使用 IPC 的账户、功能与反馈数据合同，只持有自身的交互状态和端口。

账号同步成功与账号内容变化分开处理。主进程在每次同步后更新授权和本地租约，仅账号资料、功能授权、模型配置或运行连接信息实际变化时广播快照；单独变化的 `updatedAt` 不触发通知。渲染层使用同一内容判定，未变化的同步回执保留原界面状态。人才目录、团队与人员记忆只在身份切换时重置，各自的数据刷新由领域变更通知或用户操作触发。

## 人员、团队与工作会话

`PeopleService` 提供人才简历目录与人员创建，`PeopleStore` 保存账号内的人员实例与自定义简历。系统简历由随应用发布的 `resources/people/*.md` 唯一维护，`SystemPersonTemplateCatalog` 读取并校验配置头与技能正文，不写入账号简历文件。人才库页面提供分类、搜索和简历浏览，卡片只展示标题、描述与标签，点击查看完整工作方法。用户从简历直接创建独立人员，可填写姓名、补充工作要求、表达偏好与默认能力；创建不依赖团队。人员持有专业简介、标签、模板版本及配置的不可变快照，目录更新或移除不修改已有成员。团队页面列出这些实例，支持搜索和查看详情，不再显示旧的组建团队、招募及任务管理表单。人员格式为 version 2，不读取旧格式；配置副本生成新 UUID 和独立空记忆主体，经验复制当前不开放。

`TeamStore` 保存长期 Team 聚合：成员引用、团队规范、任务及规范会话描述。Leader 是团队角色，使用独立工作会话；成员任务各建独立 ChatSession，`folderId: null`，不新增另一执行内核。Task 保存组织阶段与真实派发回执，执行完成与验收通过分别记录。同一 Person 可以跨 Team 工作，长期记忆按账号与 Person 共享，各会话上下文独立。

现有后台 Team 的 `WorkbenchBinding` 保存任务默认的 `space`、`workspaceRoot`、`browserSiteUrl`，规范会话保存其创建快照。该组织聚合及其执行发现桥仍待会话内协作批次替换，团队页面不再维护它。

`TeamService` 先登记规范会话与派发引用，`TeamExecutionService` 将任务输入写入现有 StreamRecoveryStore，再调用同一 Runtime。输入和输出由 renderer 统一投影至 ChatStateStore，主进程不并行改写完整转录。执行流持久化独立于窗口，界面先发现规范描述，再恢复快照和日志。同步保存使用规范描述的派生索引校验归属，组织事实仍由 TeamStore 持有。

Task 的阶段为 `open`、`review`、`accepted`、`cancelled`。人员在运行中提交说明与产物引用，真实完成后才进入 review；Leader 根据产物验收，要求修订时给出原因。派发回执记录实际完成、失败、取消、等待或中断，不复制模型上下文、消息或实时 Run 状态。

普通工作台沿用 `startNewChat` 与 `addWorkspaceToFolder`，显式保存 `personId: null`；未创建占位不落盘。人才库不向旧会话组创建人员会话，团队规范会话保存人员 UUID。ChatFolder 管理原会话组，删除最后会话仍可保留空组。团队选择由 executionSelection 引用规范 sessionId，消息仍仅使用 chatStore 一份缓存。

Team 任务仅按同一显式项目目录顺序派发；普通工作台保持既有并发方式，该队列不提供跨模式占用锁或文件隔离。应用退出先封闭 Team 新执行，再停止 Runtime、排空待准入派发与收场回执，随后关闭窗口及历史存储。重启将未收场派发标为中断，不自动重新执行。完整关系见 [Team 模式架构](engineering/team-mode-architecture.md)。

执行目录始终使用当前会话的受管基础目录，首次执行后固定。绑定和切换展示项目只提供项目环境事实，不改变 Node 的 cwd、人员或能力；模型可通过绝对路径处理绑定项目和其他本机文件。

## 资源空间与执行视图

资源预设的唯一来源是 `src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts`，负责初始资源绑定、工具技术说明和默认模块。职业方法来自人员配置，团队规范来自 Team，预设不决定人员身份或记忆归属。

资源空间的登记、校验和注销使用同一注册表键集。会话必须声明已注册的资源空间，退役或缺失值直接拒绝。浏览器设备模式使用 Platform 视口合同的 `mobile` 字段，未指定即桌面；视口尺寸只决定页面显示范围。

底层任务环境由描述表的 `environment` 声明，基础 Node/npm、资源操作说明与 Person 的身份指令分别装配。资源空间仍保留 `none`、`root`、`site` 绑定，普通工作台从原启动页选择类型，项目保留新建、打开与最近项目入口，浏览器保留独立起始页；人员从团队内安排任务，详见 [工作会话与资源环境](./workspace-environments.md)。

| 空间              | 绑定   | 说明                                                                                                                                                    |
| ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 系统（system）    | 无     | 处理本机事务；命令在会话的系统工作区里跑，舞台是只读文件查看器。                                                                                        |
| 项目（project）   | 项目根 | 在根内读写、运行命令；舞台是文件树 + 查看器（含 Office 预览）+ Git 状态。                                                                               |
| 浏览器（browser） | 站点   | 人员工作会话使用内嵌 webview；模型经 `velaros:browser`、`velaros:devtools`、`velaros:cdp` 操作界面上同一张页面，产物落在按站点分格的站点工作区。 |

执行视图由 `features/workbench/ExecutionWorkbench` 共用承载。普通工作台保留原类型切换与页面组合；浏览器使用网页主区、联动聊天栏及聊天浮窗。人员与团队的文件、浏览器以内部 WorkbenchStageModule 纳入资源舞台，隐藏模块保留编辑草稿和受控页面。两种界面复用现有会话、文件动作与调试组件，不增加视图持久化实体。当前模块合同用于产品内部装配，不提供外部 Workbench UI SDK。

Manual 的 folder 选择与 Team 的执行选择分别持有自己的视图引用，不按目录、站点或资源类型合并会话。

项目文件标签支持编辑与保存，沿用原始编码和换行。保存核对打开时的磁盘哈希，外部修改不会静默覆盖草稿；监听目录变化会刷新文件树和未修改的标签，已修改的标签提示冲突。截断内容和历史改动快照只读。编辑器实例不随内容刷新重建，保留光标、滚动位置与撤销记录。

项目根概览保留路径、活动标记与存在性。首次执行前的资源选择可以登记并激活执行目录；文件导航读取已授权根时，使用已校验的 `fileOpenIntent.projectRootPath` 派生局部展示根，不修改 Main 活动根、会话资源空间、执行目录或绑定。舞台消费打开请求后保留预览根；切换会话清理预览，旧回执不能消费新的打开意图。

`velaros:console` 将现有命令台提供给模型：开发服务器可在任务完成后继续运行，在后台任务页查看或停止；删除会话和退出应用仍回收进程。能力绑定宿主会话，不能用模型输入伪造其他会话身份。进程停止的回执等待异步依赖清理完成。

后台任务的登记和真实退出由 Platform 宿主观察回执交付，Desktop 直接订阅，不维护轮询中的运行副本。控制请求被接受不代表退出；进程及管道收尾确认后才释放控制台订阅和能力租约、发布退出通知。清理失败保留宿主事实并允许重试。Windows 管道中断也由 Platform 处理受管进程树，Desktop 不按依赖版本补写终止逻辑。

模型常驻说明包含 Node 环境、默认 npm 包、工作目录、执行协议与宿主能力目录入口。命令使用 Execa，计算和文件处理使用 Node 标准库；浏览器、应用命令台、跨会话协作和界面交付等能力的类型说明按需从 `VELAROS_HOST_DIR` 读取，客户端使用目录中的包名直接 import。项目事务和代码查询需要实际项目根与本轮工具授权；浏览器携带的工作目录用于产物与命令路径。修改项目源码、配置和文档时优先使用 `velaros:project`，以获得冲突保护、撤回和本轮改动记录；这是软性建议，不强制所有写入走事务。写入口为 `commit({changes})`。唯一片段直接给原文和新文；全文编辑使用 `node:fs/promises` 一次读取的字节基线和计算结果。相关文件一次提交，核对此次写入使用回执或 `inspect`，只有需要磁盘最新状态时才重读。本轮改动卡按事务和提交/撤回去重，大调用正文被裁剪时使用 Runtime 单独记录的提交事实。格式化、代码生成、批量重构等更适合现有工具链的操作可直接使用 Node 或命令，不为补记录重复写入；直接写入不计入本轮改动卡。此指引同时用于主会话与工作区内的子任务，不改变权限、事务统计边界及运行收尾后展示改动卡的时序。

Node 的每轮输入显示当前任务、有效材料、失败和后台工作；空观察区、空笔记以及内部统计由宿主保存。宿主目录里的同名 `.d.ts` 与 `.mjs` 分别提供正式类型合同和普通 ES 模块客户端，文件名由模块身份确定。

Feature 是统一安装与管理的能力单元，内部区分产品要求、Skill 操作知识、代码模块和 npm 依赖，见 [Feature 能力系统](features.md)。设置页管理能力库，会话选择与人员默认配置共同决定初始引用。Person 的 `configuration.capabilities` 保存默认 Feature id，主进程在装配时解析当前已安装、已启用的 generation 与 grants；默认引用不可用时明确失败。普通 Markdown 和 Codex Skill 在导入边界转换，正文与资源保留。

Skill 能力由自包含 TypeScript 声明生成合同，代码在独立 Node 进程中运行，每次调用经过 Kernel 并检查安装代次与授权。Person 默认引用、会话选择与资源空间内部默认项共同形成初始运行选择；全部已启用能力可被发现和按需加载，不以默认引用或 `implicit` 元数据限制发现目录。一次程序固定其环境快照，新加载的依赖在后续程序执行时生效。升级、卸载或停用阻止旧授权后续调用，已运行程序及后台任务的环境仍由租约保护。

browser Skill 可在人员工作会话中使用。Desktop 为同一会话统一提供内嵌受控页面；文件与浏览器展示由 `resourceView` 切换，不改变执行 `space`、固定目录或能力集合。浏览器、开发者工具和 CDP 共用当前会话的页面绑定，具备直接浏览器授权的人员与已加载 Skill 都能取得实际页面环境。

模型通过 `velaros:features` 查询规范、能力状态、静态校验、安装管理与按需加载。产品仅由 FeatureService 接入，人员工作会话装配时将默认引用与有效授权转换为底层依赖和租约选择；不再单独接入旧 Skill 注册表或暴露 `velaros:skills`。管理写入接入宿主确认，新安装或升级代次从下一轮进入发现目录。扩展模块通过声明的 sdkCapabilities 使用 `velaros:host` 调用系统接口；每次派生调用沿用父身份、模式和取消，重新经过 Kernel，禁止只读工具转发写入。Platform 的标准 Skill 安装器负责复制 `file:` 依赖，首次安装与锁文件恢复均可随不可变环境发布；Desktop 直接消费该安装器。

Desktop 的 JavaScript 执行统一使用随产品提供的 Node 运行 ESM。内部工具调用协议配置持久化为 `system.advancedRuntime.toolProtocol`：`auto` 跟随 Platform 评测默认，`tools` 选择原生 JSON，`text` 选择自定义文本协议；每次发送读取最新配置并传入 `createRuntime({ protocol: { transport } })`。两种入口共用执行、观察、原文绑定、异步调度与显式完成逻辑。默认 npm 仅保留 Execa、@vscode/ripgrep、globby 与 diff，文件及 JSON 使用 Node 标准库；其余非必要预装库已删除，实际需要的工作区或模块自行提供依赖。TypeScript、ts-morph 和 Prettier 由 JsTs 按需提供，版本与文档从当前运行目录发现。每个程序创建独立进程，execution 宿主统一管理审批、取消和进程树回收。自定义包按当前会话授权生成，按需导入；普通 Node 的标准库、npm 依赖和文件模块由原生解析器处理。观察及脚本维护通过只读进程口执行，额外访问范围仅包括本次输出文件与会话桥。原生工具模型默认使用 list/read/submit 材料协议整理上下文，仍校验读取授权、材料送达、资源预算和原子发布；Windows 不可用的只读进程隔离不会因此放宽。

Node 程序及其子进程使用本机访问权限。Node 内部的文件和子进程操作不形成逐条 Kernel 调用；宿主能力桥仍逐次授权。进程成功退出只证明程序正常结束，任务正确性须由实际产物与验证结果确认。

项目任务由主执行交付并报告实际检查。Context 完成前核对未决执行、必需材料与源版本，宿主收尾记录和任务状态同次 CAS 发布；不另行生成复核报告或 `verified` 状态。

## 主进程

分层与依赖方向由 `check:main-runtime-boundary` 检查：`bootstrap`（启动与对象图装配，`bootstrap/assembly/Composition.ts` 是组合根）、`application`（`runtime/` 执行协调、`state/` 状态与持久化所有者、`services/` 服务流程）、`domain`（`types/`、`rules/`，不依赖上层）、`adapters`（`ipc/`、`hooks/`、`windows/`）、`infrastructure`（`storage/`、`native/`、`HttpClient.ts`、`StandardNodeRuntime.ts`）、`utils`（无状态纯函数）。

主要服务：配置（`ConfigService`，`config/settings.json`）、账号与设备（`CloudAccountService`、`AccountRuntime`）、模型（`@velaros-ai/velaros/model` 运行时 + `ModelService`）、人员（`PeopleService`）、团队组织与派发（`TeamService`、`TeamExecutionService`）、主聊天（`ConversationRuntime`、`ChatService`）、长期记忆（`MemoryService`）、后台任务与命令台（`ShellHostRegistry`）、项目文件与 Git 状态（`ProjectFileBrowser`、`ProjectGitStatusReader`、`WorkspaceRootService`）、本轮改动（`ConversationRunChanges`）、浏览器（`BrowserService`、`BrowserUserScriptService`）、附件、更新（`DesktopUpdateService`）、Hook（`VelarHookRuntime`、本机 HTTP 端点、命令网关）。

## 长期记忆

长期记忆由 `PersonMemory` 与提供方适配器负责，设置明确选择本地无向量库或 Mem0 Cloud。每次运行固定一个提供方，按账号与 Person 共享记忆；提供方故障跳过该记忆操作，不回退、混合、双写或建立后台重试。Desktop 不自动提取整段归档或维护采集待办，具体合同与真实回执见 [人员长期记忆](./memory.md)。

## 模型上下文容量

Desktop 主任务不配置累计模型调用数或 token 额度，worker 通过 `budget: false` 明确不限累计用量；Platform 不再维护每小时模型配额。用量按请求身份统计与结算，搜索和上下文整理继续使用各自显式的有限资源预算。模型实际输入输出容量、并发调度、操作权限、取消和执行超时仍按各自合同执行。

`ConversationConfiguration` 优先使用模型解析器给出的容量。未知模型从 1,000,000 token 的试探预算开始，扣除输出预留和安全余量；主运行时的工作窗口跟随这份输入容量。`ConversationModelDriver` 复用 Platform 的编码、错误分类与有界恢复，仅在上下文超限时更新 `ConversationContextCapacity`：服务商明确给出最大容量时按它收紧，否则从被拒请求的估算附近下调 10%，由 Platform 重新整理并发送。

容量反馈按会话与模型连接配置保存在有界内存缓存里，后续提交复用；模型、端点、凭据或元数据改变后重新解析，进程重启后重新学习。仪表盘显示最近一次服务商报告的输入用量，开始发送、执行及交互恢复期间保留，收到新用量后更新。容量未经确认时显示试探预算说明，标记随用量事件和会话快照保存。

## IPC

- 通道定义在 `packages/ipc/src/channels.ts`，请求/事件契约在 `contracts.ts`，渲染层可见面在 `rendererIpcContract.ts`；产品聊天协议在 `protocol/`。
- 主进程适配器是 `src/main/adapters/ipc/*Ipc.ts`，只在 `bootstrap/ipc.ts` 统一注册；请求参数的 zod schema 写在 `adapters/ipc/*RequestSchemas.ts` 或各领域规则文件（`*IpcRequestArgSchemas`），由 `adapters/ipc/requestSchemas.ts` 汇总校验。
- 每条 renderer request 通道必须分级：高危通道要有参数 schema 并经可信 sender 门（`senderPolicy.ts`），低危通道带理由登记在 `scripts/checks/ipcRiskClassification.lowrisk.json`（`check:ipc-risk`）。

## 渲染层

- 入口 `main.tsx` → `RootRuntime`（路由、配置、账号、i18n）→ `StartupSequence` → `App`（侧栏、顶栏、页面路由）。页面是静态页表（`pages/registry`）：Teams、Workspaces、People、后台进程、归档、个人、用量、设置。Teams 提供工作、任务、成员视图；Workspaces 保留 Manual 会话组；People 分人员与模板目录。路由与导航共用页面表，执行视图按规范 sessionId 选择同一会话缓存。
- 目录：`components/`（通用与业务组件）、`features/`（chat、project、browser、memory、codeViewer、onboarding、shell…）、`hooks/`（聊天运行时与 store、设置、工作区）、`runtime/`（账号、价格、会话投影、会话渲染槽）、`styles/`、`utils/`、`i18n/`、`ipc.ts`（renderer IPC facade，所有调用经 `rendererIpc`）。
- 设置页是静态的 tab → 分区表：系统、权限、AI 模型、记忆、能力。Feature 变更统一广播，刷新能力页与权限声明；Person 默认引用在主进程装配时解析。
- 构建期 CSP 注入在 `electron.vite.config.ts`；Vite 陈旧 chunk 的自愈见 [renderer-stale-chunk-selfheal.md](./renderer-stale-chunk-selfheal.md)，widget 的沙箱预览见 [html-artifacts.md](./html-artifacts.md)。

系统配置由 Main 的 ConfigService/ConfigStore 负责校验、初始化和规范化，Config_Set 返回实际写入的快照。渲染侧按 system/browser 分域串行提交意图，只发布 Main 确认的值；读取失败时提供重试，未知配置不得提交局部覆盖。

## 数据根

当前数据格式代际为 6，只接纳同代际标记；不同代际保留原字节并拒绝启动，不读取旧格式或自动迁移，使用新数据目录重新开始。开发版在仓库 `.velaros/data`，正式版在 Electron 的 userData（可用 `VELAROS_DATA_ROOT` 覆盖）。根下有 `config/`（设置）、`logs/`、`electron/`（Electron 自身数据）、`features/`（启停与授权代次）、`skills/`（复用的安装索引、包版本、环境、租约与 npm 缓存）、`plugins/`（发行归档下载与回收）与 `storage/`：`chat/`（`folders.json` 与以完整身份哈希分隔的会话目录）、`people/`（按账号保存人员快照的 `people.json` 和自定义模板的 `templates.json`）、`teams/`（按账号保存团队聚合的 `teams.json`）、`long-term-memory/`（本地适配器按账号与 Person 分区的 Markdown 记忆）、`platform/`（工作会话执行状态与固定身份、目录绑定）等。Platform 数据跟随当前数据根隔离和回收，不读取或迁移旧的 AppData 共享命名空间。

## 构建

`electron.vite.config.ts` 一处定义三路构建：主进程原生 ESM（`build/electron/main/index.mjs`）、preload CommonJS（`build/electron/preload/index.js`）、渲染进程（React + Tailwind v4 + CSS Modules）。打包与发布见 [release.md](./release.md)。

标准 Node 由平台对应的 npm 二进制包锁定为 24.22.0，并解包到 `app.asar.unpacked`。`StandardNodeRuntime` 从包入口解析可执行文件；发布门核对文件存在及执行权限。默认 npm 环境按 Script 的实际安装版本和生产依赖闭包复制到 `resources/node-runtime`，由宿主通过 `packageDirectory` 注入，让独立 Node 从普通文件系统加载依赖。相同资源目录携带固定版本 npm CLI，供 Skill 安装器使用；用户包与应用资源分别存储。构建时保留许可证、README 和类型声明，去除开发实现源码与 source map，并生成文件哈希清单；发布门核对清单并实际运行全部默认包、ripgrep 二进制和 npm，包含跨文件符号重命名、TypeScript 标准库诊断与 TSX 格式化。Electron 保持 `RunAsNode` 关闭；真实 ASAR 回归在空 PATH 下验证应用自带 Node、默认 npm 环境、Skill 安装与重开环境、卸载后拒绝旧调用和宿主发现链路。

## 当前状态

- 已接回当前 Platform：主聊天（ScriptAct）、项目文件与 Git 状态、本轮改动卡（只看不回推）、命令台与后台任务、长期记忆、路径打开与定位、Office 文件预览、浏览器。
- 团队提供负责人对话、成员与实际进展，组织操作由负责人执行；人才库按分类展示可选简历，招募后生成不可变人员快照。简历配置与人员复制接口仅保留内部合同，当前没有管理界面。原三类工作台独立保留，双方复用同一执行内核。
- Feature 统一安装与能力管理，内部 Skill 提供操作知识。旧插件作为发行来源适配，当前分发目录提供 MarkItDown；官方可视化能力复用 widget 展示链路。

## 工作区与能力组合

人员配置声明工具与默认 Feature 引用，宿主提供本次工作实际可用的目录、页面和执行端口。Browser、JsTs、Office、ComputerUse 与 Widget 出现在能力目录；设置卡片显示名称、版本、用途和官方标记。主进程组合人员默认引用、资源条件与有效授权，模型按需加载可发现能力；JS/TS 工具由 JsTs 提供，不在聊天框预选。

统一 Skill 租约同时决定 npm 依赖与所声明的宿主能力，普通 Node 包保留原始 API。项目只读语言查询按语言 Skill 贡献装配。通用图片能力由宿主直接提供；项目空间使用项目路径约束，系统与浏览器空间使用会话本机端口。宿主按当前项目根或浏览器会话绑定能力，缺失资源时明确失败。每轮冻结版本与授权，后台进程结束前租约保护依赖。内置 Skill 由产品更新管理，用户安装包按原有导入、升级、删除流程管理。

发行资源在 node-runtime 的基础 npm 目录与 skills/<id> 的专项依赖目录分别保存，保持 README 与类型声明；Node 原生依赖解析继续优先使用工作区包。

## 本轮改动卡

项目会话由 `ConversationRunChanges` 读取本轮授权会话与子会话的事务追踪，只汇总受控提交及撤回；不扫描工作树、不创建 Git 影子 index 或检查点，也不把同目录其它会话与直接文件写入归入本轮。每轮记录调用身份边界，运行完成后由独立 worker 异步读取该边界后的原运行回执并整理补丁；不阻塞终态与下一轮。结果按原 `runId` 补入页面并进入流恢复日志，删除会话及应用退出时取消和释放后台采集。

文件清单、补丁与总字符数有界；追踪不完整时明确记录缺口。`conversation-run-changes` 在终态后异步交给渲染层，消息的 `runChanges` 驱动回答末尾的改动卡。

逐文件增删行数从完整事务独立记录，不依赖模型回执中的差量正文是否截断。追踪摘要仍保留这些统计；旧记录缺少统计且补丁不可用时显示未知，补丁省略时展开保留相应说明。

改动卡仅列可审核文本；图片、媒体、Office/PDF 等资源在清单限额与补丁读取前排除，不影响文件区中的产物。历史消息使用相同规则过滤显示与审核条目，已排除的资源不计入显示数量与增删行数。


## 能力分发与内置功能

Computer Use、Office 与可视化随 Desktop 提供，通过人员默认引用或按需加载使用。说明通过 `velaros:features.load({id})` 查询，内部并发重复加载合并为一份。Office 使用 `velaros:office-documents` 提供 Word、PowerPoint、Excel 创建与预览以及 PDF 读取和编辑。

MarkItDown 发行归档仍以 `plugin.json`、`skills/`、`resources/` 交付，下载核对版本、平台、长度、SHA-256、路径和清单。导入器将内部说明及资源整体转换为一个 Feature，再由统一环境安装器原子发布。停用、卸载和升级立即撤销后续调用，重新启用使用新的授权代次。

运行文件按不可变 generation 保留，前台与后台任务持有租约期间不回收。升级前的实例仍持有环境，或无法确认其状态时保留旧归档。所有来源的导入、安装、启停与卸载由 FeatureService 统一持有。

Desktop「设置 → 权限」统一显示 Computer Use 所需的屏幕录制和辅助功能权限，以及启用 Feature 声明的权限。读取状态不会触发系统授权，用户点击按钮后打开对应系统设置，返回窗口时刷新状态。MarkItDown 的运行资源仅从当前启用 Feature 的安装根解析。

## 聊天执行进度

界面阶段来自执行事件：准备上下文、请求模型、思考、执行、等待回答、检查结果、生成回复，以及完成、停止、失败终态。历史思考标题不能覆盖新的执行阶段。

脚本卡以真实执行回执收尾。异步脚本跨入下一模型回合后，仍定时刷新原回合的追踪；结束或取消后停止计时。等待交互卡支持主聊天框继续引导，卡片本身按回答、跳过或失效显示。表单与选择题输入框的回车复用当前卡片的下一题或发送动作，输入法选字、组合键与重复按键不触发提交。

## 产品使用统计

产品改进数据按同意状态与登录身份分层：未登录只发送基础使用时长，登录且同意后记录当前 ScriptAct 追踪的数字指标；具体字段、去重与口径见 [产品使用指标](./product-analytics.md)。

本轮代码简化的范围、保留理由和验证边界见[简化排查记录](cleanup-audit.md)。
