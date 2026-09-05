# Headless 驱动手册(velar-hooks)

> `scripts/tools/velar-hooks.mjs` 是从命令行驱动**正在运行的** VelarOS app 的遥控器:发任务、观察、批准、截图、压缩、转交。agent-lab 的显式单案例复跑与 driver 探针以它为底层;单独使用适合调试单个链路。完整命令清单直接跑 `node scripts/tools/velar-hooks.mjs` 看自带 usage,本文只记 usage 里看不出来的东西。

## 能力地图

| 类别   | 命令                                                                             | 说明                                                                                                                                                         |
| ------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 发现   | `list`                                                                           | 全部对话+工作区成员(id/space/活跃/archivedAt/executionBinding);不知道 id 先跑这个                                                                            |
| 驱动   | `send` / `guide` / `input`                                                       | 发任务/中途指导/应答"等待输入"追问                                                                                                                           |
| 观察   | `status` / `runtime` / `transcript` / `debug`                                    | debug 是全量上下文钥匙(系统提示词逐段/控制面账本/telemetry)                                                                                                  |
| 等待   | `wait` / `stream` / `follow`                                                     | 长轮询到空闲/SSE 实时流/监督循环(可 --auto-approve)                                                                                                          |
| 干预   | `abort` / `approve` / `reject`                                                   | 中止/批准/拒绝待确认工具                                                                                                                                     |
| 界面   | `focus` / `screenshot`                                                           | 窗口前置/截图存 PNG(自证界面反馈)                                                                                                                            |
| 治理   | `compact` / `arm-handoff` / `resolve-handoff`                                    | 驱动压缩/转交建议卡链路                                                                                                                                      |
| 运维   | `plugin list\|install\|enable\|disable` / `mod list\|enable\|disable`            | headless 插件市场链路 / 产品 mod 注册表(与设置页同一条激活路径)                                                                                              |
| 控制面 | `navigate` / `config get\|patch` / `bubble show\|wait\|hide` / `schedule-create` | AI 操控应用（页面导航/配置读写/引导气泡/定时任务直建）；**official/administrator 账号门控**，架构见 [ai-guide-control-plane.md](./ai-guide-control-plane.md) |

会话 id 解析:`--session` 既可传对话(folder)id 也可传工作区成员 id,统一解析到最近活跃成员;返回里的 `resolvedSessionId` 告诉你实际命中谁。**`events` 也解析**(2026-07-31 修:此前只有 SSE 分支解析,传 folder id 给 `events` 会静默返回空列表)。

**退出码**:命令级失败走 HTTP 200 + `ok:false`,CLI 会打印 JSON 到 stdout、错误摘要到 stderr,并以退出码 1 结束。shell 驱动可以直接看 `$?`。

## 按空间建会话（send 的目标空间）

`--session` 指向的会话不存在时,`send` 会按这几个 flag 新建成员;已存在的会话按它自己的空间跑,这些 flag 会被忽略。

| 空间    | 怎么建                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------- |
| system  | `send --session <新id> <消息>`（什么都不给就是它）                                                |
| project | `send --session <新id> --workspace-root <目录> <消息>`                                            |
| browser | `send --session <新id> --browser-site <URL> <消息>`                                               |
| engine  | `send --session <新id> --space engine --engine codex\|claude-code --workspace-root <目录> <消息>` |

- **空间合法值不在 CLI 里写死**:传错时网关的错误信息会把宿主注册表的全表列出来。受门控空间在 CLI 侧同样合法——「默认不出现在产品入口」与「是不是合法空间值」是两件事。
- **不给 `--space` 时空间是推断出来的**:给了 `--workspace-root` 即 project、给了 `--browser-site` 即 browser、都没给即 system(两个都给时**站点优先**)。这条规则单源在空间注册表(`inferWorkspaceSpaceFromBindings`),网关的门、send 回执的 `space`、渲染层真正建出来的会话读的是同一份——此前网关那份只认显式 `--space`、其余一律回落 system,于是最常用的隐式 project 路径回执报 `space:'system'`,而下面「判返回体」的表正教你拿它当结论。
- **显式 `--space` 时绑定参数必须配齐**:`binding='root'` 的空间(project / engine)必须带 `--workspace-root`,`binding='site'` 的空间(browser)必须带 `--browser-site`,否则判 `INVALID_WORKSPACE_ROOT` / `INVALID_BROWSER_SITE`。缺根不是"稍后再绑"——Project 的 `project:*`（含 `project:query-code`）不会进入工具清单，调用方必须先通过产品或 hook 绑定项目根，不能让模型写入隐蔽的会话临时目录。
- **合法 ≠ 此刻能干活**:受门控空间还有一道**运行期**门。门关着时 `send` 直接回 `ok:false` + `SPACE_UNAVAILABLE`,错误信息带**可执行补救**,`data.spaceAvailability` 是同一结论的机读版(`reasonCode` / `remedy.command` / `remedy.settingsCommand`)。这道门读的是空间 descriptor 的 `runtimeGate` 声明,不是网关里抄的空间闭集；新增受门控空间只要在注册表里声明归谁管就自动被罩住。`remedy.settingsPath` / `settingsCommand` 可以是 `null`，此时 `remedy.command` 是唯一可达路径，不能伪造一个不存在的设置入口。
- **engine 空间还要给 `--engine`**:engine 空间的 Velar 工具注入是**空集**,执行体只能来自 folder 的 `executionBinding`。缺引擎 id 建出来的会话是零工具 + 无引擎的空壳,发什么都不动——所以网关直接判非法而不是让它静默变砖。engine 成员也不能用 `--folder` 塞进已存在对话(绑定是 folder 级且不可变)。
- 引擎会话的 `guide` / `input` 会被判 UNAVAILABLE（外部 agent 有自己的审批与会话账本）；`list` 的 `executionBinding` 就是用来提前看出这件事的。
- **定时任务只支持 system / project / browser**:`schedule-create --space engine` 判 `SPACE_UNSUPPORTED`。这不是"门没挂上",是**结构性不支持**——`ScheduledTask` 契约里没有 engineId 这一栏（触发时跑的是 SoloExecution）。判据落在服务层（hook / renderer IPC / 提案卡三条入口共用），所以换个入口也绕不过去。
  - `schedule-create` 不给 `--space` 时同样走上面那条推断规则，带 `--workspace-root` 的任务会得到 Project Mod 工具面。

## 产品行为契约(依赖这些行为的测试/脚本注意)

- **窗口先行**:`send` 每次把会话窗口带到前台聚焦(操作可见是硬要求);workbench 任务先注册项目工作区+开窗+ready 握手后才投递,不允许后台隐形执行。
- **发送回执**：`accepted:true` 表示 renderer 已完成准备，main 已将普通 Agent 输入入队或注册外部引擎运行。回执包含 `commandId` / `messageId`，用同一 ID 关联命令与会话输入；执行结果继续通过 `runtime` / `events` 读取。
- **发送重试**：HTTP `send_task.id` 或 CLI `send --command-id <ID>` 标识同一逻辑任务。在 main 存活期间，同 ID 的在途提交合并，已接受回执至少保留十分钟；同 ID 改任务内容会拒绝。最多保留 256 份回执，容量满时明确拒绝新任务；过期或 app 重启后去重窗口结束，先查询会话输入再决定是否重新发送。renderer 在提交前丢失或准备超时（15 秒）会回失败并撤销旧投递票据，同 ID 重试生成新票据，迟到旧请求不能起跑。
- **会话选中跟随**(2026-07-17 补齐):所有 hook 可见性操作(`focus`/`send`/`screenshot`/`approve` 等,凡走 `resolveAndFocusHookWindow` 的)在窗口前置后会发 `Chat_HookFocusSession` 通知 renderer 把目标会话切成界面当前选中(等价侧边栏点击:选中+版本 bump+积压回放+工作区同步),主窗口若停在设置/归档等页面会被拉回聊天页。此前 `focus` 只做 OS 级窗口聚焦、`send` 只在**新建**会话分支激活 folder——对已存在会话界面永远不切换(所有历史自驱测试都新建会话,掩盖了这个缺口)。**例外**:目标 folder 已归档时静默不切(与 UI 点击同策略),命令仍返回 focused:true,以 `sessionFound` 与截图为准。
- **确认链路**:hook 的 `approve` 走专用 IPC(`Chat_HookResolveConfirmation`)让 renderer 正确 re-prime 流——早期版本 hook 批准后会话尾段不落盘,已修;如果观察到"批准后 transcript 冻结在确认点",先怀疑这条链路回归。
- **发送即冻结 turn-context**:hook 发送与 UI 发送同样携带环境上下文冻结(项目根 anchors 等);纯文本 hook 消息也会构造 serialized。
- **模型解析链**:每次发送实际使用的 provider/model = `send --provider/--model`(显式发送配置) > 会话粘性(该会话 composer 上次手选) > **全局 chat 配置**(设置页默认)。hook 无中生有创建的会话没有粘性值,一律落到全局默认。要让 headless 会话稳定使用某个模型，可发送时带 `--provider custom-provider --model model-id`，或用 `config patch --key chat --json '{"provider":"custom-provider","model":"model-id"}'` 改全局默认（chat 与 system 两个 key 的补丁都会广播给渲染层重读）。
- **配置补丁是深合并**:`config patch` 对**嵌套对象递归合并**、数组与标量整块替换。所以改一个深层键只写那一个键即可——`config patch --key system --json '{"advancedRuntime":{"maxConcurrentSubAgents":6}}'` 不会把同块的 `runProfileOverride` / `permissionConfirmationMode` 打回默认值(顶层浅合并的年代会,因为缺席子键随后被 Normalizer 按默认值回填)。开发引擎编排属于 Host；Claude 运行时只跟随 `claude-agent` 插件的安装和启停状态。
- **截图与页面导航是两条路**:`screenshot --session ID` 走窗口先行(前置+选中目标会话),而窗口先行会把主窗口**拉回聊天页**。所以 `navigate --page settings` 之后要自证界面,必须用**不带 `--session`** 的 `screenshot`(拍当前界面,不聚焦不选会话)。**两条路都有落定屏障**:一次桥往返 + 一小段帧预算,避免拍到切换前那一帧;`navigate` 自己也在返回前做一次(它内部只 await 到 `location.hash` 赋值返回,React 提交与绘制都在后面)。屏障覆盖不到的一格:**首次**进设置页要现下载懒 chunk,那是磁盘/网络往返——真拍到 loading 就再拍一张。
- **批准卡片**:`approve` / `reject` 不带卡片结果时,主进程按**当前挂起卡的真实动作面**补一条同向的无载荷动作。这修的是「headless 说批准、产品听成拒绝」——`proposal_review` / 定时任务提案卡这类「读卡结果决定语义」的卡,只给 `approved` 布尔会被判成退回。
  - **判据单源在动作 kind 自己身上**:「哪些动作能被 headless 代点、代点算批准还是拒绝、要不要用户载荷」由 `UserActionCard.ts` 的 `CardActionHeadlessPolicies` 声明(`satisfies Record<CardActionKind, …>` 咬合,新增动作 kind 不声明它的代点语义就编译红),hook 侧只查表。此前 hook 那侧在调用点自己写死了「批准→`acknowledge` / 拒绝→`reject`」两条,于是**真实卡型一个都没覆盖到**:preset 确认卡只产出 `acknowledge`(拒绝补不出)、插件卡的批准位是 `enable_prompt_features`(批准补不出 → 一个能力都没开却回 `approved:true`,模型随后去调根本不在清单里的工具)、`ask_user` 卡只有 `submit_form`(两个方向都补不出)。
  - **补不出来的卡不再静默**:回执的 `uncoveredCards` 逐张给 cardId + 原因——`no_matching_action`(卡上没有同向动作,如只有「继续」的确认卡收到 reject)/ `requires_payload`(同向动作是 `submit_form`/`submit_input`,值编不出来,补 `--card` + `--card-values` 即可)。
  - **代点不了时工具结果也说实话**:`show_user_action_cards` 回 `cardActionsSettled:false`、`ask_user` 回 `answered:false`,`message` 里明说"没收到任何动作结果/作答,别按已确认推进"。此前这一格回的是 `approved:true` + 一组空 answers + 「用户已作答;按 answers 里的选择继续推进」——**替用户编了一整套拍板结果**。
  - `--action-kind` **没有默认值**:省略时交主进程按卡面解析(CLI 看不到卡面,猜出来的默认值会指向卡上根本没有的按钮)。要点具体动作或填表单值就显式给 `--card` / `--action-kind` / `--card-values`(卡 id 见 `runtime` 返回的 `pendingConfirmation.userActionCards[].id`);显式永远优先。
  - **拒绝理由与卡结果并存,不二选一**。内核对 `decision.message` 原本是二选一(有卡结果就整条换成 JSON 信封),于是「补一条卡结果」会把可读的拒绝理由顶掉,模型永远收不到「为什么被拒」。三层修法:①UI 侧删掉「把卡结果 JSON 借道 `rejectionMessage` 传输」的历史约定(自内核改以结构化 `userActionCardResults` 为真源后它就冗余了,留着只会让下游把一坨 JSON 当成用户的理由读——`proposal_review` 的 feedback 被这样写进过方案制品);②内核侧把 `rejectionMessage` 一并放进同一个信封(解析端按 key 取,并存安全);③解析端逐卡 `message` 缺席时用信封级理由兜底,且只兜**未批准**的卡(批准侧的 `message` 承载的是用户填的表单/输入值,盖上去等于伪造用户输入)。
  - 因此 **`reject` 带了理由照样自动补卡结果**。这里一度加过「给了理由就不补」的保险,结果把上面三层全废了:不补卡结果 → 信封根本不建 → 理由以裸字符串下发 → 读卡的工具对它 `JSON.parse` 失败得到空数组 → `proposal_review` 的 `feedback` 落到硬编码兜底,用户写的修订方向既不进模型也不进方案制品(而回执照报 `rejectionMessageSent:true`)。所以 `reject --session S "理由"` 这个简写就是对的形式,不必再补 `--card`。理由走哪条通路看回执,**三条都到得了模型**:
    - `cardResultCount>0` = 走信封(逐卡 `message` 缺席时由信封级理由兜底);
    - `cardResultCount=0` 且 `pendingCardCount>0`(挂起确认**带卡**但一条都补不出) = 裸字符串,由读卡工具经 `readConfirmationRejectionMessage` 解出来交给模型。**这条通路此前是死的**:`readActionCardResults` 只认信封,拿到裸串 `JSON.parse` 抛错 → catch 里 warn 一句 → 返回空数组,理由既不进模型也不进任何账,而回执照报 `rejectionMessageSent:true`;
    - `cardResultCount=0` 且 `pendingCardCount=0`(权限闸 / 危险命令闸 / `interaction:confirm` 这类**终止型**确认) = 随 `EXECUTION_DENIED` 的错误消息下发,工具面映成 `tool_denied` 时 `reason` 就是那句话。**这条通路此前也是死的**:终止分支算出理由后整条不用,改抛一句硬编码的「用户拒绝了本次确认请求。」。
- **画中画取帧**:`preview` 返回体带 `frameSource`。取帧只在 `browser.automationMode === 'external'` 下成立,默认 webview 模式下窗口会开出来但**永远不出帧**——那句终态文案只渲染在预览窗内部,而预览窗按设计不可被 hook 截图,所以 `frameSource` 是 headless 唯一能拿到这个结论的地方。

## 判返回体（哪些字段是结论、哪些只是"发出去了"）

| 命令                               | 看这个才是结论                                                                                                                        | 只看它会误判成什么                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wait`                             | `settleReason`                                                                                                                        | `running:false` 同时 covers 三件事,`observedRunning` 只能切掉一刀。`settleReason` 才是结论:`completed`(这次等待里跑完的) / `already-idle`(**等待开始前就已跑完**,事件账里有历史执行活动) / `never-ran`(从未跑过——发错会话/发送被丢/桥断了,该去重启桥或重发) / `pending-user` / `timeout` / `session-not-found` / `unknown`(事件账未装配,不装作能分)。`--timeout-ms` 是**总预算**,启动宽限也被它钳住(此前 `timedOut = busy && …` 恒假,对已跑完的会话会无视 timeout 阻塞满宽限);只想复核空闲、明确没有发送在途时用 `--startup-grace-ms 0` 立刻取结论 |
| `abort`                            | `aborted`                                                                                                                             | `requested:true` 恒真;`aborted:false` = 当时根本没有活跃执行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `send`                             | `accepted` + `commandId` + `spaceAvailability.available` + `space`                                                                     | `accepted:true` 表示 main 已完成提交准入；`space` 是生效空间（已存在会话按自己的空间跑 > 显式 `--space` > 按绑定参数推断）。执行结果通过同会话事件继续读取。 |
| `navigate --page settings --tab X` | `ok` + `settingsTab`                                                                                                                  | `navigated:true` 只说明路由发出去了。未知 tab 现在判 `INVALID_TAB`;打包版里 `tools`/`mods` 这两个 debugOnly tab 判失败(它们**没有**入口可达)。**覆盖不到的两格**:`plugins` 受云端资格、`extensions` 零贡献时不渲染——那两种不可达仍会回 `navigated:true`,只有渲染层知道,要自证就补一张不带 `--session` 的 `screenshot`                                                                                                                                                                                                                              |
| `approve` / `reject`               | `cardResultSource`(explicit/derived/none) + `cardResultCount` + `pendingCardCount` + `uncoveredCards` + `rejectionMessageSent` + `ok` | 只看 `resolved:true` 看不出卡结果到底带没带、拒绝理由有没有真的交出去。**`cardResultSource:'none'` 不等于"这次确认没有卡"**——它只说"最终一条卡结果都没有";要分辨得看 `pendingCardCount`(**等着被点的阻塞卡**数,0=无卡确认如权限闸;非阻塞通知卡不计也不代点)与 `uncoveredCards`(卡在,但没有同向可代点动作 / 那条动作要用户填值——后者补 `--card-values`)。派生路径上恒有 `pendingCardCount = cardResultCount + uncoveredCards.length`                                                                                                                |
| `preview`                          | `frameSource.available`                                                                                                               | `opened:true` 只说明窗口开出来了                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `focus`                            | `list` 里该 folder 的 `archivedAt`                                                                                                    | 归档 folder 与 UI 同策略**静默不切**,命令仍回 `focused:true`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `arm-handoff` / `resolve-handoff`  | 事后 `debug` 读 `context.handoffSuggestion`                                                                                           | 两条命令恒回 `dispatched:true`;真正的布防/解析在 renderer 完成,失败(会话不存在/没有已布防的卡)只落渲染进程日志。**这是已知欠账**,补真回执要给 `Chat_HookArmHandoff` 加一次往返确认                                                                                                                                                                                                                                                                                                                                                                 |

## 坑

- **桥依赖 renderer 完成准备**：renderer HMR/重载发生在提交前时，`send` 返回投递失败或超时；恢复桥后以同 `commandId` 重试。main 已接受的任务继续由 main 持有。agent-lab 的 `ensureBridgeAlive` 可探测并恢复桥。
- **探针会话**:桥健康探测使用固定单例会话 `bridge-probe`(不要改成动态 id——历史上时间戳 id 把用户侧边栏刷出 173 个心跳会话)。
- **测试会话是真会话**:会进侧边栏与存储；批量评测后用 `bun run agent-lab clean --apply`(需停 app)清理，隔离工作目录策略见 [agent-lab.md](./agent-lab.md)。
- **app 重启流程**(main 进程改动不热载):`pkill -f "bun run dev"` → `nohup bun run dev &` → 轮询 `list` 到桥活 → `osascript activate`(不激活窗口时 send 被接受但不执行)。
- **主进程改配置要通知 renderer(已修)**:renderer 只在挂载时读一次配置,之后每次设置写入都用**手上那份**整块回写。`config patch` 只写主进程磁盘的年代,随后任意一次设置写入(甚至只是装插件触发的 provider 同步)都会用陈旧快照把补丁覆盖回去,而且一声不吭。现在 hook 的 `config_op patch` 会广播 `Config_ChangedExternally`,渲染层收到即重读——**chat 与 system 两个 key 各有一个订阅点**(`useChatConfigState` / `useSystemConfigState`)。此前只有 system 那半边接线,于是 `config patch --key chat` 钉模型写盘成功、渲染层却还拿着补丁前的整份 chat 配置,下一次 composer 改思考力度(或归一化的 silent 回写)就把它推回去了。再见到"改完过一会儿自己变回去"先怀疑这条链路,并确认改的那个 key 有接收端。
- **插件 provider 曾被冷启动重置(已修)**:provider-script 动态 provider 注册晚于配置首读,旧版 ConfigNormalizer 会把 `chat.provider` 判非法→重置回 velar 并**写回磁盘**,表现为"过几天全局默认自己变回 Velar Free"。2026-07-16 修复:归一化以磁盘 providerRuntimeConfigs 里带 providerScript 清单的行为存在证据,原样保留动态 provider 的 chat 配置与运行配置行(src/main/config/Normalizer.ts)。再见到这个症状先怀疑这条链路回归。

## 相关

- 真实任务审计与单案例复跑：[Agent Lab 产品接线](./agent-lab.md)
- Agent 链路沉淀(铁律/单源/坑):[agent-execution-hardening.md](./agent-execution-hardening.md)
