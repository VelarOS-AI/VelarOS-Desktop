# Platform 主链路接入状态

日期：2026-09-23。Desktop 使用当前 Platform 的公开包入口与 ScriptAct 会话范式。新主进程根为 `src/main/platform/`；目录与组装合同见 [新主进程根与会话职责](main-runtime-isolation.md)。

## 主聊天与所有权

`ChatService → ConversationRuntime → createRuntime → openSession → session.submit`。

Desktop 持有用户配置、窗口、IPC、产品转录与授权策略；Platform 持有模型循环、能力执行、持久上下文和运行状态。

`platform/bootstrap/conversation.ts` 连接配置服务、产品模型解析器、工作区路径和事件流。`ConversationConfiguration` 每次发送读取最新设置，通过静态导入的 `createAiSdkModelDriver` 创建当前模型驱动；模型选择与解析由产品组合根注入。`ConversationRuntime` 协调会话与产品交付，`WorkspaceSession` 持有 Runtime 会话资源。应用服务独立持有会话运行对象。

有工作区时装配当前 Platform 的 project 与本地 shell。写操作遵守宿主确认策略；命令端口使用公开 `projectCapabilityPorts.shell`，目录范围核验和项目资源门复用 Platform。会话使用业务工作区外的独立持久目录，由 Platform 在 ContextStorage 内维护真实工作区绑定。关闭后重开恢复上下文，删除会话时关闭运行并删除对应状态。

每次提交只向 Runtime 传递当前用户输入。上下文恢复由 Platform 会话负责，Desktop 保存产品转录与展示投影。

## 输入回执、正文与可靠交付

Desktop 向当前 Platform 输入传递 messageId；主输入以持久化 `input(source=submit)` 回执确认准入，追加引导以 `input-applied(inputId, turnId)` 确认进入具体模型请求。取消返回的 retainedInputIds 来自 Platform 的 `input-retained` 回执。

正文装配使用 `@velaros-ai/velaros/renderer` 的 `createActEventProjector`。实时流通过 applyLive 更新完整预览快照，accepted 将正文确认为正式消息；协议拒绝、异常终止和启动恢复清理未接受预览。运行快照同时提供回合数、失败原因、运行状态及输入队列投影。

`ChatStreamBridge` 静态导入 `createEventDelivery`，等待恢复日志初始化后接收事件，合批落盘并按生产顺序发送成功回执。`ConversationRuntime.completed` 等待产品流 flush，写盘失败会使完成结果失败。产品 JSONL、重启修复、序号和快照保存确认后的裁剪由 `StreamRecoveryStore` 管理。

恢复存储位于 `platform/streaming/`，路径和诊断由 `bootstrap/streaming.ts` 注入。它直接生成事件回执，并隔离输入、回执与读取快照的可变对象；快照确认和重启修复使用 Core `textFileIo.writeBytes` 原子替换。应用在事件生产者收尾后关闭恢复存储，封闭新操作，等待已接受的读取、确认、删除和合批写入；单项失败仍排空其他会话后聚合报告。会话目录映射由 `conversation/impl/ConversationSessionStore.ts` 持有。

辅助模型任务位于 `platform/assistance/`：服务持有运行与中断回执，纯场景规则归 utils，记忆筛选由 Memory Mod 的只读端口提供。模型解析和请求共用中止信号，计时覆盖解析阶段；退出登录中断，应用退出等待真实收尾，窗口隐藏不释放任务。翻译和建议通道独立注册。

会话只有一个执行者：`ConversationRuntime` 实现 `SessionExecutionResolver`，按会话 id 给出 `SessionExecutionPort`；端口与运行状态合同归 conversation。Hook 的事件账挂在装配根：`adapters/hooks/HookStreamEvents.ts` 给每条会话的流桥套一层记账，Hook 的事件账、实时流与监督循环从这里读到执行事件，记账失败不影响流本身。注销中断运行，退出封闭准入并等待恢复准备和插件清理，窗口隐藏保持执行；恢复代次和取消信号阻止迟到准备再次启动或确认上下文来源。

## 产品历史存储

`platform/history/` 持有可见转录、消息分页、显式回退和文件夹注册表，`bootstrap/history.ts` 注入路径、旁分区清理列表与产品消息轮次判定。消息外框、快照版本与时间线键由 `@velaros/ipc` 提供，renderer 序列化和主进程读写共用。注册表实例由组合根创建并注入聊天服务。

保存使用当前存储模块的 `SnapshotWriteQueue`，串行机制和原子文件提交复用 Core。异步准入固定输入快照，同步写换代撤销旧快照；已有索引损坏或不可读时拒绝覆盖。删除封闭写入，等待所有关联分区清理结算，读取路径只定位文件。检索状态适配和索引存储位于 `platform/application/state/` 与 `platform/infrastructure/storage/`；产品转录与 Platform 会话上下文分别由各自所有者维护。

HistoryService 统一管理产品写入、恢复确认、删除及退出回执，Hook、记忆和账本通过宿主观察端口接入。快照在准入时固定，提交成功后才确认恢复位置；删除和退出等待所有相关操作结算。

历史搜索由 Desktop 持有产品词项、高亮、排序与缓存规则，复用 Core 的 Unicode 截取和 JSON 工具。它读取完整活跃时间线并核对历史与文件夹存储代次；界面查询独立于模型上下文检索。

消息载荷也由 history 模块持有，沿用 Core 队列和原子提交。组装层注入展示摘要与运行期内容保留策略，
具体引用规则留在 `platform/domain/rules/HistoryPayloads.ts`。执行 span 和提示词审计由
`platform/bootstrap/assembly/ConversationAssembly.ts` 装配；产品历史由 manifest 与消息分片提供。

## 执行记录与请求查看

`ConversationRuntime` 在回合切换及关闭前读取 trace，使用 Platform 的 `ActInvocationSummary` 发出 `conversation-execution` notice。renderer 按调用身份更新工具卡片，分别展示执行结果和外部变更；保存与恢复沿用产品转录。

请求摘要经 `conversation-request` notice 进入调试面板，可查看封存的系统指令、消息、模型、输入计量、输出预算和内容指纹。媒体占位与截断明确标记，封存表示请求构造完成。请求按持久身份去重，最近 24 条快照进入会话保存，重开仍可查看。

## 模式与生命周期

Desktop 每次提交按当前 locale 和 executionModes，通过 `platform/conversation/utils.ts` 构造本次所需的宿主指令，交给 Runtime 的 instructions 参数参与真实模型请求、预算和追踪。

计划模式先列计划再执行，并通过 `memory.list/update` 持久维护 plan 笔记。工作笔记面板调用 Platform 的 `listNotes/readNote/setNoteResident`，支持版本化归档、恢复与正文分页。空闲读取仅打开控制会话；运行结束和驻留变更通知已打开面板刷新。

目标由 Platform `VelarosSession.getGoal/updateGoal/controlGoal` 和模型 `velaros:system` 的 `goal.get/update` 共用状态。目标模式首次发送建立目标，说明随目标模式启动注入。暂停后新消息保持暂停，明确恢复后继续；恢复通过当前 revision 控制目标。活动目标要求显式结算，停止执行保留目标状态。目标、计划说明只包含当前任务所需的执行要求，宿主控制规则由控制链路管理。

窗口隐藏时任务继续运行，流交付沿持久日志恢复。退出登录时取消活动运行并等待资源释放，重新登录后可再次发送；发送票据包含登录代次，跨注销的请求不会提交到新登录会话。退出应用时永久关闭会话入口，等待执行和控制操作收尾，再刷新产品存储。事件投影失败也会释放工作区资源。

## 包与 ESM 构建边界

主进程由 Electron 原生 ESM loader 加载。正式构建与 devFast 的入口都是 `src/main/platform/index.ts`，输出 `build/electron/main/index.mjs`；`package.json.main` 指向该产物。当前模型、运行时、能力端口、事件投影与交付能力均通过文件头静态导入使用。

`@velaros-ai/velaros` 的 ScriptAct 隔离进程和模板依赖包内资源位置，因此保留 external；脚本包 `@velaros-ai/script` 与当前模型包 `@velaros-ai/model` 同样作为原生 ESM 包加载。主聊天显式注入 Electron utilityProcess 运行器，计时、协议、QuickJS 和能力桥共用 Platform Script 实现。名单统一记录在 `scripts/build/mainExternalEsmPlatformPackages.json`，正式构建和 devFast 共用。需要内联的其他依赖由 `mainBundledPlatformPackages.json` 登记。架构门禁检查登记包的静态 ESM 引用、名单完整性及互斥关系，并拒绝主进程使用 require 或动态导入加载这些包。devFast 观察链接包产物并等待 Platform 构建锁。

preload 运行在 Electron sandbox 提供的受限 CommonJS 环境，独立生成 `build/electron/preload/index.js`；renderer 使用浏览器模块。主进程和 preload 按各自运行环境确定格式。

当前为本地已构建包联调。`@velaros-ai/core` 链接当前系统与共享目录实现；`@velaros-ai/script` 链接当前脚本运行器；`@velaros-ai/velaros` 链接当前 Runtime；`@velaros-ai/model` 链接当前 Model，主聊天、产品设置、模型验证和辅助任务使用同一包和公开工厂。Desktop 只消费公开 dist。

首次准备时，在各自仓库运行：

```sh
# VelarOS-UI 仓 packages/ui
bun run build && bun link

# Platform 根目录
node scripts/build/buildPackageTopology.mjs --for @velaros-ai/velaros
(cd packages/velaros && bun link)
(cd packages/model && bun link)
(cd packages/script && bun link)
(cd packages/core && bun link)
(cd packages/agent && bun link)
(cd packages/kernel && bun link)

# Desktop 根目录
bun install
```

发布前需将本地 link 换成已发布、可重现安装的版本，并验证包含隔离执行器资源的应用包。

## 旧包断开（2026-09-24）

Desktop 不再依赖旧的已发布 Platform 包，全部改连当前 Platform；断开的功能按领域逐个重新接入。先整理主进程，再整理渲染层。

- 依赖：`@velaros-ai/agent`、`kernel` 与 `core`、`model`、`script`、`velaros` 一样链接当前 Platform；`browser`、`computer`、`development`、`html-artifacts`、`memory`、`office`、`project`、`surface-protocol`、`system` 已从依赖移除（能力在 `@velaros-ai/velaros` 的子路径里）。`@velaros-ai/ui` 链接独立仓 `VelarOS-UI` 的 `packages/ui`（0.2.54，已不依赖任何 `@velaros-ai/*` 包）。
- 产品聊天协议（聊天请求、流事件信封、会话载荷、Hook 事件与 `chatStreamProtocol`）原来借用旧 `@velaros-ai/agent/protocol`，现由 `@velaros/ipc/protocol` 持有；主进程、共享代码与后端测试已改用它。
- 主进程组合根只装配当前能用的服务：配置、账号、资源、反馈、Hook、主聊天、产品历史、辅助任务、附件、更新、权限、模型服务与工作区根目录。已断开：旧 Mod 宿主（旧 kernel、Mod 运行时、服务、市场、能力代理与权限）、旧工具注册表与技能、旧 memory 与向量索引、旧浏览器运行时与预览、project 与 system Mod 的主进程服务、旧执行 span 诊断。
- 旧代码已删除：`src/main/kernel`、`src/main/tools`、`src/main/agent`，各 Mod 与插件的主进程部分（`src/mods/*/main`、`manifest.ts`、根 `index.ts` 与 Mod 目录/注册表），构建期 Mod 组合的主进程部分，随包技能 `resources/skills` 与 Mod 发布清单 `resources/mods`，以及只为它们存在的检查脚本、打包脚本、测试（含只测旧 `@velaros-ai/browser` 包的测试）和类型分区。主进程只剩 `src/main/platform`；`src/mods/*` 与 `src/plugins/*` 只剩渲染层与身份常量，前端改造时一起处理。
- **技能体系不按旧实现恢复，Mod 体系整个拆掉**（用户裁决：以后只设计一个扩展入口，现在不为它预留任何东西）。旧设计文档与旧实现可从删除前的提交取回。
- IPC：主进程一侧已删、渲染层还在引用的通道登记在 `scripts/checks/ipcDisconnectedChannels.json`（现剩 16 条）。它们没有主进程处理者，调用由 Electron 直接拒绝；`check:architecture` 的接线覆盖与 `check:ipc-risk` 的高危 schema 要求对名单内通道暂免。领域接回时移出名单（接上处理者后 `check:architecture` 会提示）；前端删掉引用后连同通道一起删除。
- 渲染层：
  - 协议与聊天辅助：`@velaros-ai/agent/protocol`、`chat-stream` 的导入全部改为 `@velaros/ipc/protocol`，渲染侧流消费器 `ChatStreamConsumer` 与执行模式归一化一并收进协议；目标卡的视图模型类型取自 ui 的会话卡片内容；工具参数原样保存，工具结果只做 `serializeToolResult` 序列化（主进程历史仍以它存储、去重），不再按旧回放档位裁剪。
  - 上下文用量表：去掉渲染层的本地估算。主进程收到 Platform 的 `usage` 事件时发出 `context-usage-estimate`（来源 `provider-usage`：分子是供应方报告的请求输入 token，分母是模型驱动的输入上限），用量表只显示这份数字，还没有请求时不显示。
  - 退役包：浏览器契约改用 `@velaros-ai/velaros/browser/contracts`，地址栏、截图选项与合成边界改用 `browser/renderer` 的 `browserAddress`、`browserScreenshotPolicy`、`browserComposition`（Provider 是实例方法，按方法调用）；html 制品改用 `@velaros-ai/ui/html-artifacts`。当前 Platform 没有对应物的数据形状（项目命令与 git、后台任务与命令输出、浏览器配方与站点产物、旧记忆树快照）收进 `@velaros/ipc` 的领域契约文件，服务于尚未接回的休眠界面。
  - 休眠界面：浏览器配方等界面还在，调用已断开的通道会失败。它们按领域接回或删除。
- Mod 与技能界面下线（两套体系重新设计）：
  - 删除：Mods 管理页与账户菜单入口、外部 Mod 页、Mod 外壳贡献（T1 卡片、沙箱框、原生模块、插槽、打开面板意图、Mod 工具卡）、Mod 智能体侧栏与它专用的 agent surface 会话、声明式 Mod 设置分区、技能列表与市场与预览、输入区的技能选择（草稿、队列、发送合同、Hook `send --skills` 里的 `selectedSkillIds`）、个人页「让 Agent 反馈问题」（依赖问题反馈技能）、定时任务的「从 Skill 导入」、新手引导里进 Mods 页的三步、Hook 的 `mod_op` 命令与 CLI 的 `mod` 子命令；22 条 IPC 通道及其契约（`desktopSkillContracts`、`desktopModMarketContracts`、`desktopModShellContracts`、协议里的 `mods.ts`、`types/skill.ts` 与 product-surface 契约），以及只为它们存在的存储路径与文案。
  - Mod 机制拆除（2026-09-25）：官方功能全部改为内置。`src/mods` 整个目录、身份目录与接入名单、renderer 贡献目录（页面、设置分区、工具卡、侧栏插槽、会话槽与会话卡、运行时 Provider、特殊窗口、品牌图标、工作区舞台、会话边界、顶栏状态、项目占位页、浏览器面、导航钩子、预览渲染器共 15 根贡献轴）、构建期 Mod 组合、`@mods` 别名、页面的 `ownerModId`、`Config_GetModSettings` / `Config_PatchModSettings` 与配置里的 `mods` 分片（存量值读时丢弃）、`mod.<id>` 设置页签与「扩展」页签、Hook 的 `mods` 页、`mod-data/kernel-state` 路径、埋点计数 `features.mods` / `features.voice`、只为 Mod 存在的 arch-guard 规则、四份 Mod 设计文档一并删除。代码按功能归入渲染层：`features/system`、`features/project`、`features/browser`、`features/memory`，Office 预览进 `features/codeViewer/office`，webview 分区与视口语义进 `src/shared/browser`，浏览器地址工具进 `utils/workspace`。宿主直接引用这些组件，不再经注册表。
  - 空间可用性门改成空间描述里的静态 `connected` 标记：系统与项目为真，浏览器为假（原因码 `not-connected`）；探针接口与渲染层的门 hook 删除，入口列表是常量 `EnterableWorkspaceSpaces`。浏览器相关界面（舞台、预览窗口、运行时 Provider、截图分组、浏览器设置）统一看 `BrowserWorkspaceConnected`，接回时把浏览器的 `connected` 改成真即可。
  - 行为变化：系统空间的工作区舞台此前被门关着、舞台格是空的，现在显示文件查看器；Office 文档（docx / xlsx / pptx）预览从此内置可用；Office 的 7 个提示能力入口（Office / Word / Excel / PowerPoint / PDF 转换 / PDF 编辑 / LaTeX PDF）删除，等 Office 工具接回当前 Platform 时再加。设置页改成静态的 tab → 分区表（系统 / 权限 / AI 模型 / 记忆），分区注册表删除；顶栏只剩右侧按钮区（左侧的状态位从未有人填）。
- 领域接回：
  - 路径的打开与定位（`System_OpenPath` / `System_RevealPath`）：主进程 `WorkspaceIpc` 先按会话 `resolveWorkspaceRootPath` 解析（绝对路径原样，相对路径落在会话执行根：项目会话是项目根，系统会话是系统工作区），再交给 Electron `shell`；定位前确认路径存在。打不开、找不到时返回带 `errors.systemPaths.*` 的用户可见错误，聊天消息里的打开动作按它显示本地化文案。
  - 同组的 `System_RefreshShellEnvironment`（没有调用方）与 `System_InstallTool`（旧运行时在命令缺工具时发的安装建议卡的安装动作，当前 Platform 不再产生这种卡）连同 Desktop 的安装卡件一起删除；卡片的数据投影随聊天展示按 ScriptAct 重做时处理。
  - 项目文件（`Project_ListDirectory`、`ReadFile`、`SearchEntries`、`SearchContent` 与 `RootsChanged`、`FilesChanged` 两个事件）：主进程 `ProjectFileBrowser` 只读浏览会话已登记的项目根（解开符号链接后仍须在根内），列目录按 `@velaros-ai/core/path-rules` 标出被 .gitignore 忽略的条目，预览按 `@velaros-ai/core/text-files` 解码（二进制与 16 MB 以上不预览），搜索用 Platform 的 `createLocalFileSearch`；`ProjectFilesIpc` 在根变化时广播根变更，在每轮运行结束（会话运行时新增的 `subscribeRunSettled`）时为该会话的活动项目根广播文件变更，文件树随之刷新。外部编辑器改动的即时监听还没有。Project 已加进接入名单：项目舞台、文件树与新项目工作区的「新建 / 打开文件夹」页重新出现。
  - 项目 Git：界面上真正挂着的只有文件树的 Git 状态装饰；提交、分支菜单、新建分支、远程操作这些控件早已没有挂载点。新通道 `Project_GetGitStatus` 由 `ProjectGitStatusReader` 在会话已登记的项目根里跑 `git rev-parse --show-prefix` 与 `git status --porcelain=v1 -z --no-renames`（经 `CliService`，带登录 shell 环境），路径折回项目根；找不到仓库（退出码 128）时如实回 `repository: false`，git 起不来或超时报 `errors.projectGit.statusFailed`，每轮结束随文件变更一起刷新。未挂载的 Git 控件、它们的 7 条通道、DTO 与 53 条文案一并删除。
  - 后台任务（`System_ListBackgroundTasks`、`TerminateBackgroundTask`、`TerminateSessionBackgroundTasks` 与 `BackgroundTasksChanged` 事件）：先改了本机 shell 宿主的归属。原先会话每轮运行新建一个 Platform `LocalShellHost`、结束时释放，而宿主释放会强杀它起的全部后台进程——Agent 用 `velaros:shell` 起的开发服务器、等用户输入的交互式命令，一轮结束就被杀掉。现在由应用持有 `ShellHostRegistry`：每个工作区根、每种进程约束（沙箱开或关）各一个宿主，活到应用退出；会话每轮只借用，不释放。各宿主的任务合成一张表，模型的 `listTasks`、`stop` 与界面走同一张表（按会话筛），换了沙箱设置也看得到、停得了以前起的任务。任务起来、被停下时通知；自己退出的由每秒一次的检查发现并通知（只在有任务在跑时检查），后台任务页与侧栏据此刷新。会话删除时强杀它的后台任务（停不下只记日志，不拦删除）；退出登录时强杀全部（与旧实现一致）；应用退出时释放全部宿主。停任务失败给 `errors.backgroundTasks.*` 文案（不在表里、属于别的会话、身份核对不上、期限内没确认停下）。列表不带任务输出（Platform 记录里的 `recentOutput` 最长五百万字）。没有调用方的 `System_ListAllBackgroundTasks` 删除。
  - 命令台：旧的四条通道（`Project_RunCommand`、`CancelCommand`、`GetCommandRun` 与 `CommandOutput` 事件）和它们的带序号快照确认协议换成 Platform 控制台的原语：`System_StartConsoleCommand` 在会话的执行根（项目会话是活动项目根，系统会话是系统工作区）里把用户敲的命令起成带控制台的后台任务（共享宿主，不受 Agent 沙箱设置约束、不问危险命令——命令台是用户自己的终端），`System_ReadConsoleOutput` 按游标读增量输出（任务结束后带退出码、信号、结束时间），`System_WriteConsoleInput` 写一行输入，`System_InterruptConsole` 发 Ctrl+C；停止走后台任务的终止。四条都进高危名单。渲染层命令台只在窗口打开期间、只对在跑的任务每 200ms 读一次；输入行在有控制台任务在跑时接到最新那条上（回车写输入、中断按钮发 Ctrl+C），否则起新命令。Agent 以交互方式（`velaros:shell` 的 `interactive`）起、等用户输入的命令也出现在命令台里，用户在这里给它打字——聊天里的控制台卡片随展示按 ScriptAct 重做时再做。主进程旧的命令输出存储、日志写入器、命令规则与它们的测试，`errors.commandLifecycle` 文案与界面的 cwd 解析一并删除；UTF-8 跨块解码的回归测试改在 `ShellHostRegistry.test.ts` 里经控制台读回。
  - 长期记忆（Platform ADR 0010：一个作用域一个目录的 Markdown）：主进程 `MemoryService` 持有记忆库（数据根下的 `long-term-memory/`；旧版 `memory/` 里的记忆树与文件档原样留着、不迁移），每轮按会话定作用域——项目会话按工作区真实路径各一份 `project:<路径>`，系统会话共用 `system`，浏览器会话不接；设置里的总开关关掉时一轮都不接。接上的作用域交给 Platform 运行时（模型经 `velaros:system` 的 `memory.recall/save/remove` 读写），这一轮开始时排好的索引附在宿主指令最后（前缀缓存只在索引变了时失效一次）。设置页「记忆」页签换成总开关加按作用域列出的记忆（看正文、确认后删除）；三条新通道 `Memory_ListScopes`、`ListEntries`、`RemoveEntry` 进高危名单。旧的 8 条记忆通道（存储概览、记忆树诊断、立即整理、重建派生索引、按会话排除、会话「自动记忆」开关与其变更事件）、顶栏「⋯」里的「保存本会话为记忆」、设置里的采集来源/后台生长/电池/深层回忆开关与对应配置项、旧记忆路径与文案一并删除；Memory 已进接入名单。Platform 记忆库的 `listScopes()` 原先会因根目录里的普通文件（如 Finder 的 `.DS_Store`）报 ENOTDIR，已在 Platform d7af6353 改成只看子目录。
  - LanceDB 资源插件下线（ADR 0010 删掉了向量层，插件已不起作用）：插件身份、目录描述与解析器，记忆页签里的「语义向量增强」设置与它的 embedding 配置（`memoryEmbedding`、`memory.derivedIndexBackends`），打包脚本与插件发布目录里的条目，`@lancedb/lancedb` 依赖（连同只为它存在的 `apache-arrow` 等）与打包排除项、旧的向量库路径与检索调参常量一并删除。用户机器上已装的插件文件不动（与 Workbench 共用安装目录）；Cloud 的官方插件清单里还有 `lancedb`，下次 Cloud 发版时顺手删。
  - 同时删掉渲染层已无调用方的 10 条项目通道（Git 的摘要、行数统计、差量、历史版本、日志、单文件动作与提交信息生成，检查点差量，CodeGraph 同步，项目发现重扫）及其契约；每轮结束后的 CodeGraph 同步请求与发消息前的项目发现预热随之删除——当前 Platform 的代码能力自带索引。
- 领域下线（用户裁决：浏览器改为内置、接回当前 Platform，其余休眠领域与插件全部不要）：
  - 联网搜索与图片/视频生成：三个官方 Mod（`web-search`、`image-generation`、`video-generation`，只剩设置页签与图片生成的工具卡）、4 条凭据通道（`WebSearch_*`、`MediaGeneration_*`）及其契约、47 条设置文案删除。当前 Platform 没有这两类工具；用户已存的设置与密钥不做清理。
  - 外部 Agent（ChatGPT 网页桥）：渲染层的桥（`src/plugins/chatgpt`，早已没有挂载点）、4 条 `ExternalAgent_*` 通道、桥协议（`protocol/external-agent-bridge.ts`）与契约，`chatgpt` 资源插件的身份、目录描述、解析器与打包脚本（含开发态扩展热更新），设备恢复令牌路径与 20 条文案删除；`src/plugins` 目录与它的路径别名一并删除。用户数据目录里已存的恢复令牌文件不动。
  - 语音输入：本机 whisper 转写服务与 `System_TranscribeLocalSpeech`，麦克风权限的 3 条通道、权限页的麦克风一行与主进程的麦克风请求，`whisper` 资源插件的身份、目录描述、解析器与打包脚本，Info.plist 的麦克风用途说明与 5 条文案删除；应用自己的渲染层不再放行 `media` 权限（只有录音用它）。输入框的麦克风按钮由 UI 包新增的 `features.voiceInput`（VelarOS-UI 9781514，默认开）关掉——没有 whisper 时它会退回浏览器语音识别，而 Electron 里没有语音服务，按钮只会报错。已装的 whisper 插件文件不动。
  - 标记任务（Agent 顺手登记的改进项）：`flagged-tasks` Mod（改进项页面、对话里的建议卡与状态镜像，早已不在任何贡献名单里）、9 条 `Chat_FlaggedTask*` 通道与契约、页面 id、架构检查里「标记任务代码不得回流宿主」的守卫与 32 条文案删除。旧会话里存着的 `flagged-task` 对话块照旧能读（渲染为空），它的数据类型与投影随聊天展示按 ScriptAct 重做时一起处理。
  - 定时任务：`scheduled-tasks` Mod（定时任务页、任务编辑框、运行记录与回放、对话里的定时任务提案卡，同样早已不在贡献名单里）、11 条 `Scheduler_*` 通道与契约、运行记录与执行账本的存储路径、页面 id、预览窗口对定时任务会话的排除、引导锚点、架构检查里「定时任务页不得占用 /tasks」的约束与 81 条文案删除；只有它用的 `useObjectUrl` 一并删除。数据目录里的 `scheduled-task-runs/`、`scheduled-task-ledgers/` 不动。旧会话里的 `scheduled-task-proposal` 对话块与 `flagged-task` 同样保留读取。
  - 检查点与改动撤回：发送前的工作区快照与每轮的改动归属、一轮收尾的改动采集、回溯时按快照或按路径还原文件、消息下方的「本轮改动」卡片（预览、单文件撤销与恢复），连同 8 条通道与契约（`projectCheckpointContracts`、文件改动预览/撤销/恢复的 DTO）、只为它们存在的工作区互斥锁、调试面板里的「工具 IPC」分组与 18 条文案删除。对话检查点时间线整条删除：它只为文件快照存在，`sessionLineage` 里的 `activeCheckpointId` 主进程从不读取。回溯照旧按消息截断对话，从此只撤回对话：确认框在项目空间里跑过工具时说明「回退只撤回对话，这些文件保持当前内容」（覆盖 UI 包的「没有可用快照」文案），留给模型的说明列出被移除轮次改过的文件。旧会话里存着的检查点字段读取时忽略；用户仓库里留下的影子快照 ref 不做清理。
  - 外部引擎（Claude Code / Codex）：`src/agent-engines` 整层（方言、会话服务与账本、审批 WAL、登录探针、渲染层的建工作区弹窗、就绪徽标、输入区的引擎控件与品牌标）、`engine` 空间与它的 `gated` 暴露档和「开发引擎」运行开关、成员执行体绑定、主进程按绑定派发的 `SessionExecutionRouter`、4 条 `AgentEngine_*` 通道与契约、Hook 的 `--engine` 参数与同组消息里的 `enginePowered`、会话目录下的 `engine/` 分区路径、`node-agent-engines` 类型分区、46 条文案与相关测试删除。只有引擎用到的几处一并收掉：输入区的能力位（只剩引擎会话会关它们）、目标模式询问卡的文案覆盖、运行门的补救命令与设置路径（只剩「尚未接回」一种门，用户无从开启）。存量 `space:'engine'` 会话读成项目会话，`folders.json` 里的旧绑定字段读时忽略；`folders.json` 不再为执行路由做严格读取，读不出来就当空、保存只校验待写快照。设置页插件目录里 Claude / Codex 两个插件的文案随插件系统一起删。
  - 资源插件（应用内部分）：设置页「插件」页签与市场面板、主进程的插件目录服务、下载安装器、启停注册表与各插件的定位器（CodeGraph、MarkItDown、Computer Use、Claude / Codex SDK）、4 条 `System_*AppResourcePlugin*` 通道与契约、配置里的 `appResourcePlugins.disabled`、Cloud 账号服务的插件下载口、共享资源安装根、Hook 的 `plugin_op` 与命令行 `plugin` 子命令、新手引导的插件一步、输入区的 Computer Use 能力，以及只为 Computer Use 存在的屏幕录制与辅助功能授权（4 条通道、权限页两行、Info.plist 两条用途说明）删除，权限页只剩系统通知；早已无人引用的 `desktopCodeIntelligenceContracts` 一并删除，42 条文案删除。Hook 控制面的账号门改名为官方会员判定（ultra 会员或管理员），语义不变。用户已存的配置项读时丢弃，数据目录与共享资源目录里已装的插件文件不动。插件的打包与发布也一并下线：各插件的打包脚本与归档、清单合并、离线分发包里的侧载插件、发布候选链路里的插件计划与候选（`--kind`、`--plugins-dir`、`--plugin-id` 参数随之删除，发布只剩 Desktop 本体）、`release-plugins` 工作流、`plugins:*` 命令，以及只为插件存在的 Claude / Codex SDK 与 CodeGraph 依赖。
  - 不在运行路径上的开发期产物：单独安装的文档渲染命令包 `packages/document-renderer` 与 `products/`、它的发布工作流与所有权检查；Agent 测试台 `src/devtools/agent-lab`（依赖旧 agent-lab 已不存在的子路径，node-devtools 分区与 `check:agent-lab` 一直是红的）连同 `scripts/agent-lab`、它的测试、`agent-lab` / `check:agent-lab` 命令与 `@velaros-ai/agent-lab` 依赖删除。Agent 行为验证暂时只靠 `velar-hooks` 驱动运行中的应用，需要评测台时按当前 Platform 重新设计。
- 数据：初始迁移里的记忆树建表 SQL 逐字取自当年执行的 memory 0.4.6，保证新装与老用户的 v1 迁移一致。
- 验证：node-core、node-shell、node-bootstrap、node-tests-core 类型分区通过，node-tests-runtime 除 agent-lab 测试台外通过；类型分区门、IPC 风险分级、脚本规范与根命令合同通过；devFast 主进程构建通过；临时数据目录启动收到成功标记并以 0 退出。顺带修复主窗口 closed 回调读取已销毁的 webContents 抛出异常、开发态弹框导致退出挂起的问题。渲染层改完后：web-app、web-tests-chat、web-tests-settings 分区 0 错误；渲染层与 devtools 维护测试 80 个文件全过；`electron-vite build` 通过；`check:renderer-agent`、`check:project-prompts`（含真实 HTTP 流用例，顺带核对上下文估算）转绿；以调试端口启动开发版，经 CDP 截图确认聊天页正常渲染。Mod 与技能界面下线后：全部类型分区通过（node-tests-runtime 仍只有 agent-lab）；渲染层维护测试逐文件全过；主进程维护测试除下列已知项外全过；脚本层测试与会话测试全过（`stream-delivery` 把 `@velaros/ipc/protocol` 也映射到源码，原先因外部解析到陈旧 dist 而失败）；`check:architecture` 只剩下列已知项，`check:dead-exports` 仍是 67 条；`check:ipc-risk`、`check:renderer-agent`、`check:project-prompts`、类型分区门、`electron-vite build`、启动冒烟通过；CDP 截图聊天页正常，Mod 列表与技能列表的调用失败消失，空间岛重新列出系统与项目空间。
- 已知仍红（断开前就如此，不是本轮引入）：
  - `check:main-user-copy`：`ConversationRuntime` 等 7 个新主进程文件的中文 AppError 文案会经 IPC 给用户看，应改用 `userFacingError` 加 i18n key；
  - `check:dead-exports` 67 条、`check:migrations`（迁移目录形态变了）；`check:architecture` 的渲染层 IPC `settings` 域平铺字段超限（下线前 62 个，现在 40 个，仍超上限）；
  - 导入链碰到 `import { app, ipcMain, utilityProcess } from 'electron'` 的主进程代码在 bun 下加载失败：6 个后端测试，以及 `check:chat-stream-recovery`（`ConversationAssembly` 经 `ChatStreamBridge → IpcTransport` 与 `ScriptRunner` 带进 electron）；`StorageShutdown` 测试里数据库首次关闭失败后的重开路径抛错。

## 迁移边界

| 当前部分 | 实际调用方 | 后续迁移单元 |
| --- | --- | --- |
| `platform/index.ts` 与外围 bootstrap | Electron 启动、窗口和应用服务 | 将宿主启动设施按职责迁入新根 |
| `chat/` 与产品流存储 | IPC、renderer 和会话恢复 | 定型产品 DTO 与运行事件边界，迁入对应业务域 |
| 产品模型配置与旧模型包调用 | 设置、模型验证、辅助模型任务、provider adapter | 按当前 Model 契约迁移消费者 |
| 领域能力 | browser、project、system、office、memory 等（主进程实现已删除，渲染层保留） | 用当前 Platform（`@velaros-ai/velaros`）逐域接回 |
| 技能与 Mod | 无（主进程实现与界面均已删除） | 重新设计，不按旧实现恢复 |

每轮以完整调用链为单位，接通能力、切换正式消费者、验证并删除原实现及入口，最后移除无引用依赖。类、API、事件和 IPC 使用业务命名。涉及尚未确认的产品行为时先确认语义。

## 共享合同参考

以下文档位于相邻 Platform 仓库，记录共享机制的公开合同及验收依据：

| 机制 | 文档 |
| --- | --- |
| 输入回执与正文投影 | `docs/engineering/desktop-input-receipts-and-projection.md` |
| 工作区身份与命令边界 | `docs/engineering/desktop-workspace-boundary.md` |
| 可靠交付 | `docs/engineering/desktop-event-delivery.md` |
| 宿主语言与模式指令 | `docs/engineering/desktop-host-instructions.md` |
| 运行状态 | `docs/engineering/desktop-run-projection.md` |
| 执行记录展示 | `docs/engineering/desktop-execution-presentation.md` |
| 封存请求查看 | `docs/engineering/desktop-request-context.md` |
| 目标生命周期 | `docs/engineering/desktop-goal-lifecycle.md` |

## 本轮差量与验证范围

本轮将 Electron 主进程统一为原生 ESM，入口迁到新主进程根；模型配置和会话组装按职责独立，应用生命周期直接管理会话，IPC 发送在提交前检查当前登录代次。详细 API 差量见 [新主进程根与会话职责](main-runtime-isolation.md)。

验证范围包括实际 Runtime 与模型 HTTP 流、工作区和输入边界、取消及退出、工作笔记与目标、流恢复和展示投影、IPC 授权、ESM 包边界、受影响类型分区、正式构建、devFast 构建及 Electron 入口加载。本轮执行结果、体积及已有门禁问题见 [验证记录](main-runtime-isolation.md#验证)。
