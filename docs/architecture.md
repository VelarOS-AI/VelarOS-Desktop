# Desktop 架构

VelarOS Desktop 使用统一基础会话承载聊天、人员与资源。用户可以直接开始，也可以选择已有人员、默认能力引用和多个项目。文件夹只组织会话；人才中心统一提供成员管理与人才库。Desktop 持有产品状态与资源生命周期，Platform 提供执行、上下文与领域能力，UI 提供受控展示组件。

```mermaid
flowchart TD
  Folder[用户文件夹] -. 可选归属 .-> Session[基础会话]
  Catalog[人才简历] --> Person[独立人员]
  Person -. 可选身份 .-> Context[私有执行上下文]
  Session --> Context
  Feature[默认引用与可发现能力] --> Context
  Memory[本机用户或当前人员记忆] --> Context
  Session --> Projects[绑定项目与文件展示]
  Session --> Browser[独立内部浏览器窗口]
  Context --> Runtime[Platform 执行]
  Runtime --> Child[独立子任务上下文]
  Context --> Research[共享后台查资料]
  Child --> Research
  Context -. 显式调用 .-> External[外部浏览器页面]
  Child -. 显式调用 .-> External
```

基础会话可在未登录时使用本机配置的模型。宿主提供系统执行协议、Node 环境与能力发现入口；职业指令和人员默认 Feature 引用来自已绑定人员。所有本机执行使用固定的本机存储所有者，普通对话记忆按本机资料隔离，成员记忆按人物隔离；登录状态改变仍撤销在途执行租约，后续可重新打开原本机会话。Cloud 账号控制托管模型等远程账号能力。本机 MCP 服务 签发给外部应用的授权也绑定已核验的账号会话。界面上的人员、项目和浏览器入口各自表达一种配置，不决定另一项的权限。

## 代码布局与依赖

```text
src/
  main/       主进程：bootstrap、application、domain、adapters、infrastructure、utils
  preload/    contextBridge 暴露窄 IPC 桥 window.electron
  renderer/   React 界面、会话 store 与受控产品组件
  shared/     两端共用的产品协议、投影与错误约定
packages/
  ipc/                 IPC 通道、请求/事件合同与产品聊天协议
  arch-guard-velaros/  Desktop 专属检查插件，公共引擎来自 Platform 工程包
tests/        镜像被测代码路径的回归测试
scripts/      构建、检查、开发、发布与 velar-hooks CLI
tsconfig/     四个类型检查分区
resources/    依赖快照、插件与应用资源
```

依赖身份由 `resources/runtime-snapshot.json` 固定。Desktop 仅从 `@velaros-ai/velaros`、`@velaros-ai/capabilities` 与 `@velaros-ai/ui` 的公开入口消费，不导入兄弟仓源码或私有实现。UI 不管理人员、会话、产品 store 或 IPC。来源、发布与验证约定见 [开发文档](development.md)。

`check:main-runtime-boundary` 检查主进程各层的依赖方向。`bootstrap` 在 `bootstrap/assembly/Composition.ts` 组装对象图，`application` 协调执行、状态与服务，`domain` 保存类型和规则。`adapters` 的直属目录为 `ipc/`、`hooks/`、`windows/` 和 `publicApi/`。`infrastructure` 持有存储、原生依赖与本机运行环境，`utils` 仅放无状态函数。

`adapters/publicApi/` 提供[本机 MCP 服务](public-api.md)。`bootstrap/assembly/PublicApiAssembly.ts` 组装工具及授权库。启用后只在 `127.0.0.1` 上通过 `/mcp` 接受请求。工具发现和调用均核验应用 scope 与 Feature 状态，提交与响应前复核资源权限。可信设置经 `adapters/ipc/PublicApiIpc.ts` 管理凭据，`infrastructure/storage/PublicApiGrantStore.ts` 按应用保存凭据摘要和授权范围，并将授权绑定到账号、登录会话族及本机任务库。

## 一次发送

1. `useChatExecutionSendMessage` 组装 `ChatSendRequest`，携带真实 `sessionId`、可选 `personId`、当前用户输入、附件、模型选择、推理力度、执行模式及所选能力快照；不携带工作区类型。
2. `ChatIpc` → `ChatService.handleSend` → `ConversationRuntime.resolve(sessionId).submit(...)`，核验当前执行租约、本机人员与执行绑定。文件夹归属不参与准入。发送前等待可见消息保存，使交接能够读取完整产品记录。
3. `ConversationSessionStore` 选择当前私有上下文。`WorkspaceSession` 与 `ConversationContexts` 分别为主任务和子任务装配人员、记忆、Skill 会话、Node 环境及资源端口。`MemoryContext` 从当前执行的记忆范围限时预取相关记录。
4. 对本轮开始时已绑定的项目，独立 worker 记录历史提交身份，准备完成后才向 Platform 提交当前输入。旧对话上下文由 Platform 自己保存和恢复，Desktop 不重复提交整段历史。辅助任务默认沿用本轮解析出的模型和供应商并发池，独立创建驱动和容量。Desktop 传入主辅路由配置摘要，Platform 在同一会话内复核历史候选并恢复整理耗时。
5. Platform 事件经 `ChatStreamBridge` 先进入恢复日志，再由 `Chat_StreamEvent` 投影到聊天 store。Node 输出、脚本、子任务与交互使用实际执行身份和回执。
6. 需要回答时，Platform 挂起待处理请求，界面经 `Execution_AnswerInteraction` 回答。等待交互时仍可发送引导；主进程先接纳引导，再跳过当时待处理的卡片。`Chat_Abort` 取消本轮，`Execution_ProvideGuidance` 追加运行指引。
7. 收尾等待真实执行与句柄释放，并正常结束在释放本轮执行权前读取提交回执；用户停止后不重放操作，使用独立后台信号按原回合归档已落盘的事务。补丁整理与改动卡发布随后在后台执行，并按原 `runId` 补入对应消息。消息、载荷与子线程经 `ChatStateStore` 发布唯一 manifest，文件夹注册表由独立所有者保存。

供应方凭据验证、远端模型目录和模型请求共用宿主 HTTP 传输，由 Chromium 按系统代理规则解析请求。模型请求使用会话选中的供应商和模型，未指定时读取全局默认值。Platform 发布尝试次数、限流标记和绝对重试时间，聊天页面按剩余秒数倒计时，到点显示“重新连接中”。会话分别按官方 Office 和 MarkItDown 的安装代次、启用状态与授权挂载对应模块。Office 复用 Electron 内置 Node，在独立的 Utility Process 执行。宿主入口接通已安装归档的 IPC 协议，外部转换器仍经会话的命令端口调用。

消息消费的唯一写路径是 `useChatStreamingListen` → `ChatStreamEventApplicator` → zustand store；展示组件来自 `@velaros-ai/ui/conversation`。流式节奏见 [聊天流渲染](chat-stream-rendering.md)，存储细节见 [会话持久化](chat-session-persistence.md)。

用户消息在创建时明确标注输入、引导、交互回答或宿主通知；恢复不猜测缺失分类。请求审计只保存有界元数据、实际内容指纹、准入计量及真实已发布帧引用；完整请求只用于当前编译与发送。Desktop 直接消费 Platform 的 `ActRequestSummary`，直播与读盘使用同一守卫。

## 人员与私有上下文

人才库汇集 VelarOS Cloud 公开发布的简历与 Desktop 导入或创建的本机简历。Cloud 目录由公开 `GET /v1/people/templates` 提供，Desktop 无需登录，经现有 Cloud 路由读取并校验版本化响应。人才中心 `/teams` 默认展示「我的成员」，通过页签进入人才库（`?view=library`）。成员、公开目录和本机简历分别读取，Cloud 离线时仍可查看与招募已保存的自建简历。仅进入人才库或点击刷新时读取远程目录，聊天选人、成员详情与记忆不需要读它。

人才库展示岗位摘要、来源标记并提供分类筛选，成员列表展示头像、姓名和专业。点选简历或成员打开档案，返回时保留筛选和列表位置。仓库简历展示 README 封面，招募后按入口文件与仓库快照根目录组装工作指令。招募公开简历时重新读取服务器配置，招募自建简历时读取本机条目。姓名、专业简介、标签、工作要求、偏好和默认能力保存为独立成员快照。创建成功后打开新成员档案，可开始绑定该成员的新会话或查看记忆。详情见 [People](people.md) 和 [长期记忆](memory.md)。

`PeopleService` 协调简历创建、招募与成员操作。`PersonTemplateStore` 在 `storage/people/templates/entries/<id>/` 发布自建简历和对应仓库快照。`PeopleStore` 将本机人员保存在 `storage/people/people.json`，格式版本为 4，不包含账号哈希或账号子目录。负责人也是普通人员配置，子任务可以绑定已有人员或使用匿名 worker。编辑成员保留 UUID 和记忆主体，后续执行读取更新后的配置。删除后由历史存储在各会话写入队列中清空对应的成员绑定，保留消息分片和历史执行上下文。窗口收到删除广播后同步解绑，启动恢复完成后再根据本机成员目录核对绑定。编辑和删除在同一存储队列中核对版本并原子写入。人员配置副本生成新 UUID 与独立空记忆主体。

`conversation.json` 的 `accountHash` 记录固定本机所有者的散列，并保存固定执行目录、当前 `contextId` 和上下文清单。连续使用同一人员与执行依赖时复用当前上下文；更换人员或依赖时创建新上下文，再切回先前人员也不重开旧执行上下文。`ConversationHandoffService` 从产品历史分页生成可见正文与产物交接资料，不读取旧人员的内部思考、工具结果、笔记或记忆。项目事务等共享资源仍归产品会话持有。

每个子任务拥有独立上下文、默认能力与 Node 环境；指定成员时绑定自己的人员记忆，匿名 worker 使用派发材料。已绑定的子任务人员身份保存在其 ContextStorage 中，不能通过修改档案续用另一人的内部上下文。同一人员可用于多个产品会话，长期记忆按人员在本机共享，会话执行上下文仍各自独立。

`MemoryService` 绑定普通对话的本机用户记忆或已核验的成员记忆。两种范围和项目记忆都经 `velaros:system` 的 `memory` 操作。Desktop 为每次执行固定归属和提供方。详见 [长期记忆](memory.md)。

## 会话组织与本机目录

`chatStore.chat.activeSessionId` 是唯一会话选择，始终保存真实会话 ID。`folderId: null` 表示根层会话；用户可以创建和命名文件夹，再移动会话。文件夹只保存组织与排序，不派生执行身份、工作区类型或组内活动成员。首条用户输入生成会话标题，手动重命名后不再覆盖。

侧栏把置顶的根层会话和文件夹集中显示在顶部。拖动可调整会话顺序，也可在文件夹与根层之间移动会话。根层的手动序号跟随会话保存，文件夹内沿用成员引用顺序。

未使用的占位会话不落盘；启动恢复后没有可见选中会话时，将当前占位对话登记为侧栏中的新对话。第一次发送、选择人员或绑定资源等实际操作也可建立真实会话。会话与文件夹分别保存归档状态。归档文件夹隐藏其内容；单独恢复其中一个会话时将其移到根层，其他会话与文件夹保持原状。

本机聊天历史和 Hook 可见会话目录不按账号分区。`velaros:sessions` 面向目录中现有的真实会话，不以同一文件夹作为协作边界，不创建隐式目标；Hook 也只接受真实 `sessionId`。继续运行与读取私有 Platform 上下文仍核验本机所有者、当前执行租约及上下文绑定；账号登录和退出不重新分配本机会话、成员或记忆。

同伴请求来源取消会撤销尚未交付或准入的输入并立即结束自己的等待；Platform 已接纳的 input 或 steer 由目标会话持有，不因来源迟到取消改写成未接纳。并发请求各自持有等待边，循环等待明确拒绝；关闭与删除继续等待真实执行收尾。

新对话沿用当前会话的供应商、模型、推理力度、思考过程显示和执行模式。欢迎页占位对话使用同一套继承规则。

模型菜单的选择只写入所操作的会话。模型目录更新时，暂时不可用的已选模型仍保留在会话中。外部任务的供应商和模型参数只对当前发送生效。

## 项目、文件与浏览器

聊天链接通过 `Browser_EnterSite` 同时提交网址和展示意图。主进程先展示本地窗口，再导航目标站点。连续点击同一待加载链接合并为一次导航。地址栏、后台站点和模型继续沿用各自的展示策略。宿主包的 `ConversationLifecycle` 管理运行、交互卡、控制队列与删除互斥，Desktop 保留账号授权和句柄借用检查。

统一工作台由 `ExecutionWorkbench` 承载聊天及按需文件展示。顶栏左侧分别绑定人员和项目，展示人员头像和姓名、当前项目图标和名称。顶栏右侧直接提供浏览器和控制台，启用调试功能时显示调试面板入口，最右侧切换文件侧栏。点击已绑定项目切换当前文件视图，文件侧栏可独立收起、重开、调整宽度与放大还原。项目绑定由 Main 的 `ConversationResourceStore` 保存在会话目录的 `resources.json`。活动项目仅用于展示，执行始终使用会话受管基础目录，首次执行后固定。模型可通过绝对路径处理绑定项目及其他本机文件。

项目文件标签支持编辑与保存，沿用原始编码和换行。保存核对打开时的磁盘哈希，外部修改不会覆盖草稿。目录监听刷新文件树与未修改标签，已修改标签提示冲突；截断内容和历史差异只读。编辑器保留光标、滚动位置与撤销记录。聊天中的项目文件和本机文件共用会话文件标签，重复打开同一文件会选中原标签。跨根打开项目文件按文件所属根读取，不改写活动根、执行目录或绑定；在同一窗口切回会话时恢复侧栏、文件标签顺序和选中项，保留未保存的草稿，其他磁盘文件在选中时重新读取。迟到结果不能抢走当前标签的焦点。

顶栏的浏览器按钮通过 `Browser_ToggleSessionWindow` 切换窗口显示，消息链接和 Hook 可直接唤起窗口。控制台按钮可打开和关闭控制台窗口。主任务每次运行首次打开或交互时自动显示当前产品会话的同一个浏览器窗口，本轮随后隐藏时继续使用原页。首次创建以 880 × 640 为目标尺寸，相对 Desktop 主窗口居中，并限制在同一显示器的可用区域内。`BrowserSessionWindows` 通过原生 `did-attach-webview` 将窗口内唯一的 `about:blank` guest 交给运行时，强制固定分区、沙箱、上下文隔离和禁用 Node。浏览器隐藏后保留窗口位置和当前页面；离开站点、删除会话或退出应用时释放。独立 `#/browser` 路由只装配浏览器控件与配置。

独立窗口沿用既有浏览器设计：地址栏与导航、起始页搜索、视口模式和分辨率、边缘拖动、页面缩放、截图快门及缩略图、已保存内容和网页脚本。已保存内容与网页脚本各自使用独立窗口，重复点击唤起原窗口。界面按实际内容区域缩放 guest 的展示外框，不把展示比例混入页面缩放；菜单、缩放浮条和截图反馈与页面由 DOM 正常合成，不隐藏或替换网页来显示控件。

手动前进、后退与刷新直接操作当前页面的原生历史，页面事件推动标题、加载和导航状态更新；模型操作继续通过运行时端口。窗口标题展示当前完整地址，首页显示本地化的浏览器名称；初始化空白页不作为站点地址发布。仅网络加载失败使用宿主错误页，HTTP 错误响应仍展示站点正文，保留站点验证和交互。运行时仍向模型报告真实 HTTP 状态。页面重定向后，显示操作使用当前站点，不重放原请求地址。首页没有站点地址、标题或加载错误，不展示上一站点的运行时错误。普通状态通知保留当前视口模式，仅外部改变分辨率时切换到固定视口。窗口文档重载会销毁原 guest，宿主在同一窗口接收新的唯一 guest，不沿用已经结算的页面等待。

主、子任务查资料统一使用 `velaros:web`，后台页面使用独立 partition，全应用最多同时打开四页，排队可取消，读取完成即销毁页面。`velaros:browser`、`velaros:devtools` 和 `velaros:cdp` 绑定主任务的内置页面。主、子任务如需外部浏览器，通过 `velaros:external-browser`、`velaros:external-devtools` 和 `velaros:external-cdp` 显式选择同一执行上下文的外部页面，用完随上下文释放。能力端口按实际执行身份路由，通用 Node 和桌面控制仍使用其本机权限。内置页共享持久化浏览器 partition；站点产物按现有站点键保存（公网按主域名与端口，本地按 host），用户脚本跨站点共用索引。截图需要临时改变画面时，独立窗口在 guest 上显示定格图并回执，结束后移除。

项目选择器在搜索框下依次显示「已绑定项目」和「最近绑定」。最近记录读取本机 `config/recent-projects.json`，按最近选择倒序保留最多 20 个仍存在的项目，并标出当前会话已绑定的条目。绑定或切换项目后选择器继续打开，文件侧栏保持原有开合状态。解除绑定或删除会话后仍可从最近记录再次绑定。项目和人员选择器的列表超出高度上限时在弹层内滚动。

## 本轮改动

`ConversationRunChanges` 按本轮开始时绑定的项目分组，只汇总本轮主任务和子任务成功执行的 `velaros:project.commit`。同一事务重试只计一次，同一文件多次提交时累计行数并按顺序保留逐次补丁。审核读取归档补丁。

worker 只读取执行追踪和事务回执。清单与补丁体积有界，不能取得的行数显示未知。取消运行时跳过采集；删除会话和应用退出时取消、排空并释放 worker。`conversation-run-changes` notice 携带原 `runId`，经恢复日志补入历史消息。

## 能力与执行环境

Feature 是统一安装与管理的能力单元，包含产品要求、Skill 操作知识、代码模块和 npm 依赖，见 [Feature 能力系统](features.md)。设置页管理安装目录。主进程将会话手选引用、人员 `configuration.capabilities` 与项目绑定自动启用的能力合并为初始上下文，并按实际安装解析 generation。默认引用不可用时明确失败，不静默替换。

默认引用控制初始上下文与可见说明，不是人员或资源类型的工具白名单。所有已安装能力均可发现和按需加载；基础会话、主任务与子任务不因职业或页面展示被阻止导入其他能力。一次程序固定其环境快照，新加载依赖在后续程序执行时生效。升级与卸载撤销旧代次后续调用，前台程序和后台任务持有的依赖由租约保护。

模型经 `velaros:features` 查询能力、读取说明、校验和按需加载。每次宿主派生调用沿用实际执行身份、模式与取消信号，重新经过 Kernel；安装管理写入使用真实宿主确认。默认引用不替代账号租约、操作系统权限和具体资源检查。普通 Node 文件及子进程操作使用本机访问权限，不形成逐条 Kernel 调用。

修改源码、配置和文档时推荐使用 `velaros:project` 获得冲突核对、撤回与事务证据，相关文件可一次 `commit({changes})`。格式化、代码生成和批量处理可直接使用现有 Node 或命令工具。项目根、浏览器页面等当前事实通过环境提供，不拼成人员的固定身份说明。

`velaros:console` 允许开发服务器等进程在本轮结束后继续运行，后台任务页可查看和停止。登记与真实退出来自 Platform 的宿主回执，Desktop 不维护轮询副本。停止请求被接受不代表退出；进程、管道与依赖释放确认后才发布退出通知。清理失败保留事实并允许重试，删除会话和退出应用仍负责回收。

模型在同一个执行入口按任务选 Python 或 Node，无需先执行一次 Node。两者都支持文件读写和 JSON。Python 可把文件遍历、CSV 合并、Excel 输出、数值计算、绘图和图片处理合在一个脚本里。JavaScript 工具链、`velaros:` 导入和观察使用 Node。普通 Python 文件读写遵循本机权限，项目文本需要冲突检测或撤销时使用授权的 `velaros.files`，更新时传入先前读到的原文。

解释器协议允许会话中途启用 Python。模型每帧看到的 `runtime.environment.python` 表示当前会话是否可用，仅可用时提供 `pythonPackages` 和 `pythonUse`。主程序或管道中包含 Python 时才申请其安装代次租约，停用后禁止继续派发。不会回退到系统 Python，也不会换语言自动重试写操作。

主任务和子任务使用同一套产品运行环境，各自保留会话和权限边界。Python 的 `from velaros import computer` 调用当前会话已挂载的 `velaros:cua`，仍经过 ComputerControl 授权、暂停、停止和截图附件通道。宿主未挂载时不提供该入口。串联程序时，后续步骤只从标准输入接收前一步的文本，不继承能力桥。跨语言共享大文件走工作目录。

Desktop 的 JavaScript 执行统一使用随产品提供的 Node 运行 ESM。宿主核验并维护实际可执行路径，以产品运行时的逻辑身份绑定会话。首次从旧物理路径绑定切换时沿用可见历史交接。内部工具调用协议配置持久化为 `system.advancedRuntime.toolProtocol`：`auto` 跟随 Platform 评测默认，`tools` 选择原生 JSON，`text` 选择自定义文本协议；每次发送读取最新配置并传入 `createRuntime({ protocol: { transport } })`。两种入口共用执行、观察、原文绑定、异步调度与显式完成逻辑。默认 npm 仅保留 Execa、@vscode/ripgrep、globby 与 diff，文件及 JSON 使用 Node 标准库；其余非必要预装库已删除，实际需要的工作区或模块自行提供依赖。代码语义查询由 Project 的内置语言服务提供。每个程序创建独立进程，execution 宿主统一管理审批、取消和进程树回收。自定义包按当前会话授权生成，按需导入；普通 Node 的标准库、npm 依赖和文件模块由原生解析器处理。观察及脚本维护通过只读进程口执行，额外访问范围仅包括本次输出文件与会话桥。原生工具模型默认使用 list/read/submit 材料协议整理上下文，仍校验读取授权、材料送达、资源预算和原子发布；Windows 不可用的只读进程隔离不会因此放宽。

Node 程序及其子进程使用本机访问权限。Node 内部的文件和子进程操作不形成逐条 Kernel 调用；宿主能力桥仍逐次授权。进程成功退出只证明程序正常结束，任务正确性须由实际产物与验证结果确认。

项目任务由主执行交付并报告实际检查。Context 完成前核对未决执行、必需材料与源版本，宿主收尾记录和任务状态同次 CAS 发布；不另行生成复核报告或 `verified` 状态。

## 公共宿主服务

Desktop 和 ADE 直接依赖同一版 `@velaros-ai/host-runtime`。签名路由、共享账号池、后台检索页面、更新状态机和子任务投影由该包实现。Desktop 注入系统代理、本地设备状态、更新规格和人员信息，离线授权仍保存在产品目录。界面只从浏览器安全入口读取通知类型与校验函数。

## 账号、配置与调试

自定义网关的每组地址与密钥作为一个可命名的供应商连接。首组沿用协议标识，新增组用协议和独立 UUID 标识，名称仅参与展示。查询和执行前按连接取出凭据并映射到协议，连接删除或未配置时拒绝执行。

聊天配置只保存供应商与模型选择，凭据和端点由系统供应商配置持有。渲染预检与运行装配消费同一配置；未知供应商明确失败，不替换模型或回读旧凭据。系统配置由 Main 的 `ConfigService` / `ConfigStore` 校验、规范化并返回实际写入值；渲染侧按 system/browser 分域串行提交，只发布 Main 已确认的快照。

「设置 → 模型 → 网页搜索厂商」在浏览器搜索、Tavily 和一个自定义厂商之间切换。自定义厂商使用完整搜索端点（例如 FreeLLMAPI 的 `/freellm/v1/search`）和 Bearer 密钥。验证自定义配置会通过同一 Platform 搜索链路发起一条测试查询。Main 将当前厂商和已保存的凭据原子写入独立加密文件 `config/web-search-credentials.bin`，向界面只返回端点、名称和密钥配置状态。接口失败由搜索调用报告；移除当前厂商的凭据后切回浏览器搜索。

账号凭据续期保留同一登录会话的执行租约；换号、重新建立登录会话或退出登录时撤销旧代次准入并等待能力释放。迟到响应不会复活旧租约。后台同步仅在账号内容、授权或运行连接事实变化时广播；单独变化的 `updatedAt` 不重建界面。本机人员目录和记忆不因账号切换重置，领域刷新使用自己的通知。

调试面板可选择当前或历史 `contextId`，并在该上下文中查看主任务及子任务记录。增量游标是 `{contextId, sequence}`；只对同一上下文使用序号，切换上下文后重新读取，不把两个人员上下文的序号合并。历史详情同样携带 `contextId`，读取不改变当前执行上下文；主进程验证上下文属于该会话及当前授权账号。

## 模型上下文容量

Desktop 主任务不配置累计模型调用数或 token 额度，worker 通过 `budget: false` 明确不限累计用量；Platform 不再维护每小时模型配额。用量按请求身份统计与结算，搜索和上下文整理继续使用各自显式的有限资源预算。模型实际输入输出容量、并发调度、操作权限、取消和执行超时仍按各自合同执行。

`ConversationConfiguration` 优先使用模型解析器给出的容量。未知模型从 1,000,000 token 的试探预算开始，扣除输出预留和安全余量；主运行时的工作窗口跟随这份输入容量。`ConversationModelDriver` 复用 Platform 的编码、错误分类与有界恢复，仅在上下文超限时更新 `ConversationContextCapacity`：服务商明确给出最大容量时按它收紧，否则从被拒请求的估算附近下调 10%，由 Platform 重新整理并发送。

容量反馈按会话与模型连接配置保存在有界内存缓存里，后续提交复用；模型、端点、凭据或元数据改变后重新解析，进程重启后重新学习。仪表盘显示最近一次服务商报告的输入用量，开始发送、执行及交互恢复期间保留，收到新用量后更新。容量未经确认时显示试探预算说明，标记随用量事件和会话快照保存。

## IPC 与界面入口

通道定义在 `packages/ipc/src/channels.ts`，请求/事件合同在 `contracts.ts`，渲染入口在 `rendererIpcContract.ts`；产品聊天协议在 `protocol/`。主进程 IPC 适配器由 `bootstrap/ipc.ts` 统一注册，renderer 统一经 `rendererIpc` 调用。高风险通道必须提供参数 schema 并通过可信 sender 校验；其余通道在低风险清单登记理由。

主入口 `main.tsx` → `RootRuntime` → `StartupSequence` → `App`。页面表统一提供会话、人才中心、后台进程、归档、账号、用量和设置；人才中心通过页签管理人员实例与浏览人才简历，侧栏只保留一个人才中心入口。独立浏览器路由使用自己的轻量页面。设置分区涵盖系统、权限、模型、记忆与能力。

构建期 CSP 在 `electron.vite.config.ts` 注入，陈旧 chunk 自愈见 [渲染分块恢复](renderer-stale-chunk-selfheal.md)，小部件沙箱见 [HTML 产物](html-artifacts.md)。

## 数据根

产品数据根优先取 `--data-root` 和 `VELAROS_DATA_ROOT`，未指定时开发版使用仓库的 `.velaros/data`，Windows 正式版使用程序目录中的 `data/`，macOS 和 Linux 正式版使用 Electron userData。Windows Setup 与 ZIP 版共用目录归属规则。Setup 和卸载器通过独立的 Windows PowerShell 助手维护数据目录。应用内更新由 Electron 校验并展开 ZIP，助手持有应用进程句柄，等到应用退出后切换目录、处理回滚和重启。Windows 覆盖安装、应用内更新和默认卸载均保留 `data/`，明确选择清理时才删除带 Desktop 归属标记的数据目录。正式版 Electron 用户配置与 VelarOS 共享账号状态仍由各自的系统用户路径管理。

启动不以全局格式代际阻止整个应用运行。每个存储文件独立校验当前格式；损坏的会话在侧栏显示灰色损坏图标。可核验的文字支持只读打开，缺少可读内容时保留列表项和右键操作。不读取旧正文格式或自动迁移。文件夹注册表损坏时隔离原文件，再按正常会话恢复列表。数据根独占锁和写入校验继续生效。

根目录包含 `config/`、`logs/`、`electron/`、Feature 导入暂存、Skill 安装与租约、发行下载，以及 `storage/`。其中 `chat/` 保存本机会话、文件夹和项目绑定；`platform/` 保存产品会话与私有执行上下文；`people/` 保存本机独立人员快照；`long-term-memory/` 为本地记忆适配器目录；`browser-sites/` 保存站点产物与用户脚本。不再保存长期 Team 聚合。具体目录与发布顺序见 [会话持久化](chat-session-persistence.md)。

## 构建

`electron.vite.config.ts` 一处定义三路构建：主进程原生 ESM（`build/electron/main/index.mjs`）、preload CommonJS（`build/electron/preload/index.js`）、渲染进程（React + Tailwind v4 + CSS Modules）。打包与发布见 [release.md](./release.md)。

独立 CPython 3.12 及常用库位于 ASAR 外的 `resources/python-runtime`，与 MarkItDown 插件隔离。构建时校验解释器归档和所有 wheel 的 SHA-256，按 [依赖锁](../scripts/build/python-requirements.txt) 安装。构建和打包后分别检查导入、Excel 写入与回读、PNG 生成。终端用户无需联网或配置系统 Python。

首装介质通过 `runtime-seed.tar.gz` 交付 npm CLI 和默认包。Windows 首装及升级统一执行 Electron 内置 Node，轻量的 `node.exe` 启动器保留参数、标准流和退出码。npm 原生扩展按实际打包的 Electron 版本选择头文件。核心更新可迁入已核验的同代旧包，完成后退役可核验的旧 Node 副本。旧卸载器的路径由转发入口接管。macOS 和 Linux 继续由安装介质提供标准 Node。运行时支持口径为 Node 24+。Windows 发行门用实际启动器验证子进程的能力加载与原生扩展编译。

## 能力分发与内置功能

可视化随 Desktop 提供。Office 与 Computer Use 从官方归档安装并启用后，可由人员默认引用或按需加载。说明通过 `velaros:features.load({id})` 查询，内部并发重复加载合并为一份。`velaros:office` 提供 Word、PowerPoint、Excel 创建与预览以及 PDF 读取和编辑。其执行入口和专用依赖随 Office 归档交付。

MarkItDown 发行归档仍以 `plugin.json`、`skills/`、`resources/` 交付，下载核对版本、平台、长度、SHA-256、路径和清单。导入器将内部说明及资源整体转换为一个 Feature，再由统一环境安装器原子发布。卸载和升级撤销旧安装代次的后续调用；启停偏好单独存储，调用时同时核验激活状态和安装代次。

运行文件按不可变 generation 保留，前台与后台任务持有租约期间不回收。升级前的实例仍持有环境，或无法确认其状态时保留旧归档。所有来源的导入、安装与卸载由 FeatureService 统一持有。

Desktop「设置 → 权限」统一显示 Computer Use 所需的屏幕录制和辅助功能权限，以及已安装 Feature 声明的权限。读取状态不会触发系统授权，用户点击按钮后打开对应系统设置，返回窗口时刷新状态。MarkItDown 的运行资源仅从当前已安装 Feature 的安装根解析。

## 聊天执行进度

界面阶段来自执行事件：准备上下文、请求模型、思考、执行、等待回答、检查结果、生成回复，以及完成、停止、失败终态。历史思考标题不能覆盖新的执行阶段。

脚本卡以真实执行回执收尾。异步脚本跨入下一模型回合后，仍定时刷新原回合的追踪；结束或取消后停止计时。等待交互卡支持主聊天框继续引导，卡片本身按回答、跳过或失效显示。表单与选择题输入框的回车复用当前卡片的下一题或发送动作，输入法选字、组合键与重复按键不触发提交。

## 产品使用统计

Desktop 的本地调试侧栏与改进报告共享执行评测口径。改进报告默认开启，沿用已有关闭选择，使用独立的假名化安装标识。登录状态不影响采集，详情见 [产品使用指标](./product-analytics.md)。

本轮代码简化的范围、保留理由和验证边界见[简化排查记录](cleanup-audit.md)。

Desktop 将命令台绑定到调用会话，执行和副作用登记由 `@velaros-ai/host-runtime/ConsoleModule` 处理。`ProjectChanges` 按项目相对路径归并提交记录并限制补丁体积。目标卡、实时脚本输出和终端配色来自 `@velaros-ai/ui`，产品提供动作、翻译和主题变量。每个渲染环境独立创建输出存储。

归档依赖收集、Windows Node 启动器、更新验证和安装校验由独立开发依赖 `@velaros-ai/host-build` 提供。升级时在 Platform 运行 `bun scripts/release/sync-platform-consumer.mjs --consumer <产品根目录> --release-ref <版本>`，依次选用 `v1.0.18`、`host-runtime@1.2.0`、`host-build@1.2.0`、`engineering@1.1.0` 和 `ui@1.1.33`。在产品仓执行冻结安装与归档校验。

生产构建调用 `@velaros-ai/host-build/bundleSizes` 核对主入口和首屏文件。主进程、首屏、渲染脚本、样式和最大资源的大小只作报告。`bun run scripts:run check:bundle-budget` 仍可复核本地产物。
