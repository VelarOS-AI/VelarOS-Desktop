# 接入当前 Platform

Desktop 已断开旧的已发布 Platform 包，全部改连本机当前 Platform（`package.json` 里的 `link:`），再按领域逐个接回。本文记现状：哪些已接回、哪些已下线、还差什么。主线怎么走见 [architecture.md](./architecture.md)。

## 分工

- **Desktop**：窗口与界面、IPC、账号与模型配置、产品转录（会话、folder、消息载荷）与流恢复、宿主指令与确认策略，以及本机能力的宿主（项目文件、shell 宿主、记忆库）。
- **Platform**：模型循环、ScriptAct 脚本执行、能力实现、会话上下文与运行状态。Desktop 每次提交只传当前用户输入，上下文由 Platform 会话自己恢复；`ConversationSessionStore` 只记会话到 Platform 状态目录的映射。
- Platform 的包只经公开入口消费（`check:sibling-sources`）。Desktop 要 Platform 加 hook、改接口或修 bug 时，先和维护者确认，Desktop 侧先绕开推进。

## 各域状态

| 域               | 状态   | Desktop 侧                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主聊天           | 已接回 | `ConversationRuntime` → `WorkspaceSession`（`createRuntime`）；业务代码在产品自带的 Node.js 进程里跑，受控宿主维护使用 utilityProcess（`ScriptRunner`）；事件经 `ChatStreamBridge` 回窗口；一次运行一条助手消息，脚本卡由回合追踪的执行摘要驱动；子任务（`velaros:agents`）用 Platform 的默认配置 `worker`（与主会话同一个模型、同一套模块），每次派发或续跑是会话里的一个子 Agent 线程，画成原来的子 Agent 卡、挂在派发它的脚本卡后面，运行期间每秒重读执行中的回合与还有子任务在跑的回合，卡片实时更新；通用操作使用 Node 标准库，应用能力通过宿主目录按需发现，每帧带上系统描述；`ask` 的选项与表单画成阻塞表单卡，确认卡带危险命令的操作详情、拒绝理由回传（`ConversationInteractions`）；目标模式把消息随 `submit` 交给 Platform 作目标，模型用 `done("完成依据")` 收尾；模型的思考摘要按回合画成思考块（`ConversationThinking`），翻译由 Desktop 的辅助模型做 |
| 项目文件         | 已接回 | `ProjectFileBrowser` + `ProjectFilesIpc`：只读浏览会话登记的项目根，每轮结束广播文件变更；外部编辑器改动的即时监听还没有                                                                                                                                                                                                                                                                                                                                                                                                        |
| 项目 Git 状态    | 已接回 | `ProjectGitStatusReader`（`Project_GetGitStatus`），只给文件树做状态装饰                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 本轮改动卡       | 已接回 | 项目会话每轮开跑前 `ProjectRunCheckpoints` 用影子 index 拍下工作树（私有 ref `refs/velaros/run-changes/…`，不动用户的 index、HEAD、分支与 stash），收尾时比出这一轮改了哪些文件，发 `conversation-run-changes`，记在运行消息上，回答末尾画成改动卡（`MessageFileChangeSummary`）；ref 比完即删。不回推，不分谁改的，详见下                                                                                                                                                                                                      |
| 命令台与后台任务 | 已接回 | `ShellHostRegistry`：每个工作区根 × 沙箱开关各一个宿主，活到应用退出，会话每轮借用；命令台走 `System_*Console*` 通道                                                                                                                                                                                                                                                                                                                                                                                                            |
| 长期记忆         | 已接回 | `MemoryService`：数据根下 `long-term-memory/`；作用域按空间描述的 `memoryScope` 分：项目会话按真实路径 `project:<路径>`，浏览器会话按这一轮开始时的站点 `site:<站点>`（与站点工作区同一分格），系统会话共用 `system`                                                                                                                                                                                                                                                                                                            |
| 路径打开与定位   | 已接回 | `WorkspaceIpc`（`System_OpenPath` / `System_RevealPath`），相对路径落在会话执行根                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Office 预览      | 内置   | `features/codeViewer/office`，纯渲染层；Office 工具入口等 Platform 有对应能力时再加                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 浏览器           | 已接回 | `BrowserService` 持有进程唯一的 Electron 浏览器运行时，按会话登记站点；浏览器空间的会话每轮挂 `velaros:browser`、`velaros:devtools`、`velaros:cdp`，均按需发现，操作界面上同一张受控页面；详见下                                                                                                                                                                                                                                                                                                                                    |

## 浏览器

- 运行时一个进程一份（`bootstrap/assembly/browser.ts`），页面发起的权限请求经 `SessionPermissionService` 交给运行时，由模型或用户处理；一个网站有多个 Passkey 账号时弹对话框让用户选。
- 每个会话都挂浏览器，用哪种按工作区定，不是设置：浏览器工作区用界面上的内置浏览器（webview），别的工作区用外部浏览器。模型需要浏览器时从宿主目录查询并加载 `velaros:browser` 客户端。
- 站点上下文只在主进程内存里（`BrowserService`）：界面进站、模型 `open`、页面自己导航都改这里，改完经 `Browser_SiteChanged` 通知界面。应用重启后界面按持久化的最后地址重新进站，并把存下的前进后退历史随挂接交给运行时恢复；Electron 只在没加载过页面的 webContents 上恢复历史，所以占位 webview 挂上时不加载 `about:blank`（`WindowManager` 的 `will-attach-webview`）。
- 浏览器工作区的会话在跑、用户切到了别处：舞台卸载、webview 没了，运行时要页面时主进程开一个不显示的后台页面（`BrowserBackgroundPages`，同一个分区与沙箱）顶上，加载完站点再交给操作；界面挂回 webview、这一轮结束、离开站点或应用退出时关掉。用户切回来时页面在界面里重新加载。后台页面不算应用窗口（`listAppWindows`）。
- 模型的空间端口按会话绑好，站点每次调用现读；登录墙门控一轮一份，命中时弹必须用户亲自裁决的确认卡；截图经 `attachImage` 交给模型。浏览器会话每帧的 `runtime.environment.browser` 是当前页面的地址、标题与待处理的弹窗、下载、权限请求。
- 站点工作区按站点分格（`browser-sites/<站点>`，跨会话共用），截图、PDF、录屏、trace 都落在 Platform 定的 `artifacts/<类别>/` 下，制品面板按这几类列。用户脚本住在 `browser-sites/_user-scripts`，跨站点共用；模型建的一律先停用，页面就绪后注入命中的已启用脚本。
- 外部浏览器：模型 `open` 时由 Platform 优先接用户开着、并在 `chrome://inspect/#remote-debugging` 允许了远程调试的 Chrome，没有就拉起 VelarOS 自己的 Chrome（用户数据目录 `external-browser-profile`，登录状态留着）；每个会话一个标签页。站点只给模型用，不通知界面、不算会话的工作区；用户把 Chrome 关了，下一次操作在原来的站点上重开。
- 画中画观察窗（`BrowserPreviewService`）从运行时对会话的页面持续取帧，内置浏览器的后台页面也出帧。后台页面一开就自动给那个会话开画中画（不抢焦点，标题用会话标题），后台页面关了画中画跟着关（`linkPreviewsToBackgroundPages`）；外部浏览器用户自己看得见，不开。退出登录时停掉全部取帧流。velar-hooks 的 `preview` 回执里的 `frameSource` 说明此刻能不能出帧。

## 已下线

下列领域按用户裁决删除，不按旧实现恢复；旧代码可从删除前的提交取回。

- Mod 机制：官方功能全部内置。以后只设计一个扩展入口，现在不为它预留任何东西。
- 资源插件与插件市场（LanceDB、whisper、ChatGPT 桥、CodeGraph、MarkItDown、Computer Use、Claude / Codex SDK），以及它们的打包与发布链路。
- 技能（skill）体系。
- 浏览器配方（recipe）：Platform 按 ADR 0011 删掉，由脚本时间线接替；Desktop 的配方预览、试跑与「保存为流程步骤」一并删除。
- 定时任务、标记任务。
- 改动撤回与对话回溯：消息上没有回溯入口，文件与对话都不回退。检查点只剩本轮改动卡比改动用的那一份（见下），比完即删，不能拿来还原。
- 外部 Agent（ChatGPT 网页桥）、外部引擎（Claude Code / Codex）。
- 联网搜索、图片与视频生成、语音输入（输入框的麦克风按钮由 UI 包的 `features.voiceInput` 关掉）。
- Agent 测试台（agent-lab）与单独发布的文档渲染命令包。Agent 行为验证暂时只靠 velar-hooks 驱动运行中的应用。

存量数据的处理：

- 配置里已删领域的字段读时丢弃（`mods`、`appResourcePlugins`、`memoryEmbedding`，以及没有功能再读的整个 `project` 域——项目发现与 Git 凭据——、`mcpServers`、`advancedRuntime.maxConcurrentSubAgents`）。`ConfigStore` 读到与归一化结果不同的设置文件会当场重写，所以这些字段在升级后第一次启动就不在盘上了。
- 用户数据目录里已装的插件文件、`scheduled-task-runs/`、`scheduled-task-ledgers/`、旧版 `memory/`、外部 Agent 的恢复令牌都不动；用户仓库里旧版留下的检查点影子 ref（`refs/velaros/checkpoints/…`）也不清理。
- 旧会话照常可读：`flagged-task`、`scheduled-task-proposal` 对话块渲染为空，检查点字段读时忽略，`space: 'engine'` 的会话读成项目会话。
- Cloud 的官方插件清单里还有 `lancedb`，Cloud 下次发版时删。

## 本轮改动卡

用户要回原来那张「AI 改动」卡，但不要回推按钮（09-27）。

- 拍：项目会话（有项目根、项目根在 git 工作树里）每轮开跑前，`ConversationRunChanges` 让 `ProjectRunCheckpoints` 用这个会话在这个项目根上的持久影子 index（会话存档区的 `run-change-indexes/`）暂存项目根之内的工作树（`git add -A -- .`，遵守 .gitignore；项目在更大的仓库里时不碰外面的文件），写出无父提交挂到 `refs/velaros/run-changes/<会话>/<一次性 id>`；不跑用户仓库的钩子，也不按 `commit.gpgSign` 签名（不弹口令框）。拍检查点与打开 Platform 会话并行，提交输入前最多等 10 秒：再慢（大仓库头一次要算全部哈希）这一轮就不出卡，检查点在后台拍完即弃，下一轮 index 已经热了。不是 git 仓库、拍不成都不拦运行。
- 比：运行收尾、终态之前，用同一份 index 把工作树写成 tree，拿检查点提交比（`--relative`，项目是大仓子目录时只看它自己），清单最多 1000 个文件，补丁按文件与总量都有上限，超出的只给计数；最多比 30 秒。用户停下的运行、应用退出时不比。比完删掉 ref。影子 index 读不动（残留的锁、引用了已被 gc 收走的对象）就换一份新的重拍一次。
- 发：`conversation-run-changes` 通知（`src/shared/conversation/ConversationRunChanges.ts`），渲染层记在运行消息的 `runChanges` 上，随消息落盘；没有改动不发，比不出来发一份带原因的，卡片说读不出来。
- 画：UI 包的 `messageFileChangeSummary` 槽位（`MessageFileChangeSummary`）：「N 个文件已更改 +a -d」、逐文件展开看差异、点开在项目舞台里打开；「审核」给每个文件备好前后全文开成对比页签，改过的文件读此刻的内容按补丁倒推，对不上（之后又改过）的只打开它现在的样子。UI 只在运行正常完成（或没有运行标记）时画这张卡。
- 没有的：撤销 / 恢复、按检查点还原、对话回溯；改动不分 AI 与 AI 之外（运行期间用户自己或别的会话改的也在里面）——旧版的改动归属靠旧运行时的写文件工具与命令时间窗，当前 Platform 没有对应的钩子。

## 已知仍红

- 暂无：全部门与测试是绿的。

## 已知问题

- velar-hooks：Hook 事件账只在内存里，应用重启后 `wait` 会把之前跑过的会话判成 `never-ran`。

## 待办

- 接入子任务（`velaros:agents`）时，给子任务的上下文状态补上剩余轮数、时间与调用预算；主线到点会封段续跑，不给这些数字。

## 聊天展示改造方案（09-26）

用户定的方向：HTML 的自定义流式渲染不要了，widget 保留；控制台卡片、旧对话块、与用户的交互卡（带选项的提问、表单、确认）一并重做，方案自定。卡片外观沿用脚本卡的规矩：不画状态图标，底色表状态，左边图标表种类。

1. **删 HTML 流式制品**（已完成）。Platform 从不产生 `html-artifact`，Desktop 的 `<artifact>` 解析器也早删了，剩下的都是死链：UI 删 `html-artifacts` 的协议解析与运行时一半（留文档壳、尺寸、外链这些 widget 要用的）、`HtmlArtifactBlock` 组件与 `html-artifact` 块类型、正文 ```html 代码块的预览开关、`html-preview` 里只给流式用的参数；Desktop 删协议类型与投影分支。存量会话里的 `html-artifact` 块在读入时转成一段 ```html 代码的正文，内容不丢、不再渲染。
2. **widget 接回 ScriptAct**（已完成；沙箱默认色只给没写 `fill` / `stroke` 的图形，模型自己写的颜色照它的来；旧注册表路径与 widget 制品存储已删，命令台还在用的命令详情组件留着）。旧的 `ui:show_widget` 工具随旧运行时没了，渲染器也因旧工具调用一律画成通用步骤卡而断了。Platform 加 `velaros:widget`：`show({ title, code, height? })`，`code` 是一段 HTML 片段或 SVG，只能在 execute 里调；宿主在 `createRuntime` 给 `widgets` 回调就挂上，不给就没有。Desktop 将它登记到按需发现的宿主目录，回调发 `conversation-widget` 通知，渲染层在运行消息里加一个新的 `widget` 块，UI 用原来 widget 的沙箱预览、工具栏、全屏与 `sendPrompt` 回传画出来。旧工具调用那条注册表路径（`ToolCallBlock`、各工具渲染注册）与只为它服务的 widget 制品存储一起删。
3. **交互式命令进命令台**（已完成；按用户要求不做聊天里的控制台卡片，复用已有的命令台）。模型用 `velaros:shell` 的 `run` 带 `interactive` 起的交互式后台命令，本来就会出现在命令台里（带控制台的后台任务，机器人图标），输入行接在最新一条还收输入的任务上。补的是：常驻的命令台入口监听当前会话「任务起来了」的通知，起来的任务收输入就打开命令台（已开就聚焦）；管道背后的进程不回显，命令台把写进去的一行补进输出。Platform 给模型的说明从「聊天里的控制台卡片」改成「控制台」。本机宿主没有 PTY，只读 tty 的提示（如 bash 的 `read -p`）在管道下不出现。
4. **旧对话块**（已完成；旧运行时的动作卡与提问卡读入时转成回看用的交互卡，结果照当时的作答写上；这一版认不出来的块——别的版本写下的、没发布过的——读入时一律去掉，不再让整页渲染出错）。标记任务、定时任务提案、工具安装建议、项目/能力自动批准提示这五种块已经没有地方产生，界面上有的什么也不画、有的还画着指向已删设置的卡。类型、投影、插槽、组件、文案全删；会话读入（整段载入、翻旧消息、子 Agent 线程里的消息）时统一丢掉这些已退役的块，不再因为不认识的块报错。`assistant-generated-file`、`assistant-source` 留着只读显示。
5. **交互卡重做**（已完成；按用户要求，带选项的提问与表单沿用原来的轮播提问卡作答——逐题左右切换、最后一页发送，表单里的真假题是「是 / 否」两个选项，多题时标必填；回答过的交互卡与 widget 不收进「已处理」）。现在是三套：提问/表单卡在消息里、确认卡和「等待补充信息」卡挂在对话末尾，样式各不相同，确认卡把说明压成一行、回答过的卡重载后答案丢失。改成一套：每个交互请求（带选项的提问、表单、普通提问、确认、危险命令确认、登录墙、能力申请）都是运行消息里的一张交互卡，和脚本卡同一副外框——左边图标表种类，底色表状态（等你回答是淡蓝，已回答/已批准淡绿，拒绝/跳过淡红，失效淡灰）。等待时展开：完整说明保留换行，选项是整行可点的单选/多选（带推荐标记和说明），表单逐项排列、必填有标记，危险命令把命令和目录单独列出，登录墙的按钮就叫「继续」；回答后收成一行，写明答了什么（选了哪些、填了什么、批准还是拒绝及理由），重载后照样在。普通提问也能直接在输入框里回答。主进程为每个请求发 `conversation-interaction` 通知、收到回答或运行收尾时更新状态，回答走一条新的通道按请求身份交回 Platform；velar-hooks 的批准、拒绝、回答改走同一条路。旧的动作卡、轮播提问、确认卡、等待输入卡里只为旧运行时存在的部分删掉。

每一步只跑受影响的门与测试，做完一步在真机上看一遍再提交。

## 命令台真终端改造（09-26）

用户批准：交互式命令改成真终端，多条命令各有各的终端，运行中的输出看得到。三期都已完成（09-26）。

1. **真终端**（已完成）。Platform 本机 shell 宿主加可选的终端工厂 `terminal`（宿主注入，Platform 不带原生依赖）：给了就在伪终端里起交互式任务，控制台报 `pty`，写输入原样进终端（回车是 `\r`），中断写 Ctrl+C 走终端行规程，新增改尺寸与控制台输出订阅（推送，读游标接口留着补历史）；受管进程的来源从「子进程」放宽成「子进程或终端进程」，收尾规矩不变；给模型的 `listTasks` 输出去掉终端控制序列；macOS 沙箱放行打开自己的 `/dev/tty`。Desktop 用 `@lydell/node-pty`（与 Workbench 同版本，按需加载，没有二进制就退回管道），打包解包 `node_modules/@lydell/**`；命令台每条任务的输出区换成 xterm（移植 Workbench 的终端实例、视图、主题与输出总线），输出直写 xterm 不经 React。
2. **多条命令**（已完成；按用户看截图的要求：标题栏只留一个终止图标、不写状态与 shell 名，左右两栏同一行高、下边线对齐，不整块着色、选中用中性浅灰，只有非零退出码标红）。命令台改成左边任务列表、右边选中任务的终端：焦点在哪个终端按键就进哪条，底部输入行只起新命令；当前会话 Agent 新起的命令自动弹出并选中，切回有命令在收输入的会话不弹窗，顶栏命令台入口带数字角标。
3. **运行中输出（聊天）**（已完成）。Platform 的 `createShellCapabilityModule` 加可选 `output` 回调：前台命令跑着时每段输出带上会话、`executionId` 与调用 `invocationId` 交给宿主（经调用上下文与 `runCommand` 选项里的 `onOutput` 传到本机宿主）。Desktop 每次运行建一块运行中输出的账：按执行对到脚本卡（还没对上先攒着），200ms 节流发 `conversation-command-output`，调用有了结果或运行收尾发空串清掉；渲染层把它截在会话 reducer 之外，存进按卡订阅的小仓库，不进会话记录；UI 脚本卡经块钩子 `useScriptLiveOutput` 取，运行中在标题下露最后三行等宽淡色字。

## Platform 侧的共享合同

这些文档在 Platform 仓 `docs/engineering/` 下，记录 Desktop 与 Platform 共用机制的公开合同与验收依据：

| 机制                 | 文档                                       |
| -------------------- | ------------------------------------------ |
| 输入回执与正文投影   | `desktop-input-receipts-and-projection.md` |
| 工作区身份与命令边界 | `desktop-workspace-boundary.md`            |
| 可靠交付             | `desktop-event-delivery.md`                |
| 宿主语言与模式指令   | `desktop-host-instructions.md`             |
| 运行状态             | `desktop-run-projection.md`                |
| 执行记录展示         | `desktop-execution-presentation.md`        |
| 封存请求查看         | `desktop-request-context.md`               |
| 目标生命周期         | `desktop-goal-lifecycle.md`                |
| 工作笔记             | `desktop-working-notes.md`                 |
| 思考摘要             | `desktop-reasoning.md`                     |
