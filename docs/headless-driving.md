# 用 velar-hooks 驱动运行中的应用

`scripts/tools/velar-hooks.mjs` 经本机 HTTP 端点驱动正在运行的 Desktop：发任务、看运行态、批准或拒绝、截图、改配置。参数全表跑 `node scripts/tools/velar-hooks.mjs --help`；本文只记 usage 里看不出来的约定，以及返回体该看哪个字段。

## 连接

- 主进程在 `127.0.0.1` 上起 `VelarHookHttpServer`（端口 `VELAR_HOOKS_PORT`，缺省 48741），把地址和本次启动的 token 写进 Electron userData 下的 `velaros-hooks-endpoint.json`（权限 0600，退出时删除）。`VELAR_HOOKS_ENDPOINT_FILE` 改文件位置，`VELAR_HOOKS_TOKEN` 固定 token，装配在 `src/main/bootstrap/assembly/HooksAssembly.ts`。
- CLI 依次找 `<VELAROS_DATA_ROOT 或 ./.velaros/data>/electron/velaros-hooks-endpoint.json` 和正式版 userData 下的同名文件，所以驱动开发版要在仓库根目录跑；同时给 `VELAR_HOOKS_URL` 与 `VELAR_HOOKS_TOKEN` 就不读文件。
- 请求要带 `Authorization: Bearer <token>`（或 `x-velar-hook-token`）。带 `Origin` / `Sec-Fetch-Site` 头、或 `Host` 不是本服务回环地址的请求一律 403：端点只给本机 CLI，浏览器页面（含 DNS rebinding）进不来。
- 除三条同伴命令外都要求已登录，未登录回 HTTP 423 `LOGIN_REQUIRED`；退出登录会中断在途投递与等待，SSE 流推一条 `auth_required` 后关闭。
- 命令级失败是 HTTP 200 + `ok:false`：CLI 打印 JSON、在 stderr 给错误摘要并以退出码 1 结束，shell 直接看 `$?`。

| HTTP 路径                         | 用途                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /v1/hooks/commands`         | 全部命令，body 是 `{ kind, ... }`；类型在 `packages/ipc/src/desktopHookContracts.ts`，校验在 `src/main/domain/rules/HooksCommands.ts` |
| `GET /v1/hooks/events`            | 事件账（`afterSequence` / `sessionId` / `kinds` / `limit`）                                                                           |
| `GET /v1/hooks/stream?session=ID` | SSE 实时流                                                                                                                            |
| `GET /v1/hooks/health`            | 探活，同样要 token                                                                                                                    |

## 命令

| 类别   | CLI                                                      | 说明                                                                                             |
| ------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 发现   | `list`                                                   | 全部 folder 与成员：id、space、workspaceRoot、标题、消息数、`archivedAt`                         |
| 探活   | `ping`                                                   | renderer 桥 ping/pong，不建会话、不发消息、不聚焦                                                |
| 驱动   | `send` / `guide` / `input`                               | 发任务 / 给正在跑的一轮追加引导 / 回答「等待输入」                                               |
| 观察   | `runtime` / `status` / `transcript` / `debug` / `events` | 实时运行态 / 该会话最近 50 条事件 / 磁盘转录 / 请求摘要与执行记录 / 事件账                       |
| 等待   | `wait` / `stream` / `follow`                             | 长轮询到空闲 / SSE 逐行推送 / 轮询监督（可 `--auto-approve`）                                    |
| 干预   | `abort` / `approve` / `reject`                           | 中止本轮 / 批准或拒绝待确认                                                                      |
| 界面   | `focus` / `screenshot` / `preview`                       | 前置窗口并选中会话 / 截主窗口 / 浏览器画中画（当前恒失败，见文末）                               |
| 控制面 | `navigate` / `config` / `bubble`                         | 页面导航 / 读改配置 / 引导气泡；只对 ultra 会员或管理员开放，否则错误消息以 `FEATURE_GATED` 开头 |

- `--session` 可给 folder id 或成员 id：主进程解析到成员（folder id 取该 folder 最近更新的成员），回执的 `resolvedSessionId` / `sessionFound` 说明实际命中谁；`events`、`stream` 用同一套解析。
- 事件账只在内存里，保留最近 1000 条（查询缺省 100 条、最多 1000）。`stream` 只推 `command.*`、`execution.state` 与去掉高频增量和遥测后的 `execution.agent`，每 10 秒一条带 `idleMs` 的心跳；CLI 见到 `done` / `aborted` / `error` 就退出，`--keep` 保持连接。
- `follow` 每 `--interval` 秒（缺省 2）同时轮询事件与运行态，最长 `--timeout` 秒（缺省 180）；见过活动后连续 3 次空闲才结束，避免刚发出、还没开跑时就误判完成。

## send

- 目标会话不存在时按参数新建成员：给 `--browser-site` 即 browser，给 `--workspace-root` 即 project，都没有即 system（两个都给时站点优先）。推断单源在 `inferWorkspaceSpaceFromBindings`，网关的空间门、回执的 `space`、renderer 建会话读的是同一个函数，结论不会互相矛盾。
- 显式 `--space` 只认 `system` / `project` / `browser`，且绑定要配齐，否则回 `INVALID_WORKSPACE_ROOT` / `INVALID_BROWSER_SITE`。`--folder ID` 把新成员追加进该 folder，folder 不存在就以这个 id 新建。已存在的会话按自己的空间跑，这些参数被忽略。
- 浏览器空间还没接回当前 Platform，新旧会话的 send 都回 `SPACE_UNAVAILABLE`，`data.spaceAvailability` 带 `reasonCode: 'not-connected'`。
- 每次 send 都会前置并聚焦主窗口、选中目标会话（`HookWindowCommands.focus` → `Chat_HookFocusSession`）；冷启动窗口先等 renderer 完成磁盘水合、上报 `Chat_HookBridgeReady`，最多 15 秒。
- 回执在 Platform 会话接纳本轮输入之后才返回：主进程给 renderer 一张投递票据，renderer 组好请求经 `Chat_Send` 带回，`ChatService.handleSend` 等到接纳（`VelarHookTaskDeliveryRegistry`）。`accepted:true` 只表示已接纳，结果看 `runtime` / `wait` / `events`。
- 重试：同 `--command-id`（HTTP 的 `id`）的在途提交合并，已接受的回执在本轮结束后再保留十分钟；同 id 换内容会被拒；最多 256 份，满了拒新。renderer 15 秒内没把请求提交回来（重载、窗口销毁都会这样）就判失败并作废票据，同 id 重试拿新票据，迟到的旧提交起不了跑。去重只在主进程存活期间有效。
- 目标会话正在跑时 send 失败，改用 `guide` 或等本轮结束。

| 发送配置                         | 去向                                                                                                                                                                          |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--provider` / `--model`         | 显式值 > 会话上次手选（`selectedProvider` / `selectedModel`）> 设置里的全局 chat 配置；hook 新建的会话没有手选值，落到全局默认                                                |
| `--reasoning`                    | 思考力度五档 off / low / medium / high / ultra，交给模型解析                                                                                                                  |
| `--prompt-features a,b`          | 覆盖会话 promptFeatures（renderer 由它派生 HTML 制品解析开关等）；主进程不读                                                                                                  |
| `--run-profile`                  | 随请求下发，当前主进程不消费                                                                                                                                                  |
| `--image a.png,b.png`            | 最多 4 张、单张不超过 5MB，等价输入框贴图                                                                                                                                     |
| `--goal-mode` / `--no-goal-mode` | CLI 写成 `config.goalMode`，网关 schema 不认、直接丢弃。执行模式只能经 HTTP 的 `config.executionModes`（`goal` / `plan`）指定，省略时沿用会话当前模式，system 空间去掉 `goal` |

HTTP 调用方还可以给 `config.requireExactModel: true`：指定的 provider/model 不可用时直接失败，不回落到别的模型。

## 判读返回体

- `wait` 看 `settleReason`：`completed`（这次等待里跑完）/ `already-idle`（等待开始前就跑完了）/ `never-ran`（从没跑过：发错会话、发送被丢、桥断了）/ `pending-user` / `timeout` / `session-not-found` / `unknown`。只看 `running:false` 会把前三种混成一件事。事件账不跨重启，应用重启后此前跑过的会话会判成 `never-ran`。`--timeout-ms` 是总预算（缺省 110 秒，钳在 1–300 秒）；启动宽限缺省 15 秒（不超过 60 秒和总预算），确定没有发送在途时用 `--startup-grace-ms 0` 立即取结论。
- `abort` 看 `aborted`：`requested:true` 恒真，`aborted:false` 表示当时没有活跃运行。末尾的原因只记进事件账，不给模型；要让模型知道就用 `guide`。
- `approve` / `reject` 必须带 `runtime` 返回的 `pendingConfirmation.confirmationId`，与当前待确认不符就失败。当前 Platform 的确认只收一个布尔：拒绝理由与卡片结果不会传进会话，`rejectionMessageSent` 只说明调用方给了理由；确认也不带操作卡，`--card` 系列参数会被判为卡不存在。
- `approve` / `reject` 同时给 renderer 发 `Chat_HookResolveConfirmation`，走与界面点击相同的状态转换（`applyConfirmationResolveToSession`）把会话从待确认切回运行并重新开流，界面与运行态不分叉。
- `navigate --page` 取 `chat` / `tasks` / `archive` / `profile` / `token-usage` / `settings`；设置页 `--tab` 只有 `preferences` / `permissions` / `model` / `memory`，别的回 `INVALID_TAB`。
- `focus` 对已归档的 folder 与界面同策略不切换选中，命令照样回 `focused:true`；要分辨就看 `list` 里该 folder 的 `archivedAt`。
- `transcript` 读磁盘转录：正文截到 4000 字、思考 1200 字、工具结果 4000 字（参数原样），其它块（含 html-artifact）逐字段截到 600 字透传。`debug` 读 renderer 存下的会话快照：最近 24 条请求摘要、执行记录与上下文用量；`--full` 放宽摘要截断并给出全部用量遥测。

## 截图、配置与坑

- `screenshot --session ID` 会先选中会话，选中又会把主窗口拉回聊天页；`navigate` 之后要拍当前页面必须省略 `--session`。两种截图与 `navigate` 返回前都做一次桥往返再等约 180ms，首次进入懒加载页面仍可能拍到加载态，再拍一次。截图写到 `--out-dir`（缺省系统临时目录）。
- `config patch --key chat|system --json '<JSON>'` 是深合并：嵌套对象递归合并，数组与标量整块替换，所以改深层一个键不会把同块兄弟键打回默认值。回执里的凭据显示为 `[configured]`。
- 写完配置主进程广播 `Config_ChangedExternally`，renderer 的 `useChatConfigState`（chat）与 `useAppConfigState`（system）重读。理由：renderer 每次写设置都整块回写手上那份，不重读就会用补丁前的快照把补丁盖回去。以后开放新的配置 key，接收端也要接上。
- 探活用 `ping`，不要发消息探活（会建出真会话）。`alive:false` 多半是没有窗口，或 renderer 还没就绪（重载中、编译报错）。
- 主进程代码改动不热载：`bun run dev` 下输入 `r` 重启 Electron，或用 `bun run scripts:run dev:auto`；重启后轮询 `ping` 到 `alive:true` 再发任务。
- 测试会话是真会话，会进侧栏和存储，测完删掉。
- `preview` 当前恒失败：浏览器画中画没接进 hook 装配（`src/main/bootstrap/assembly/hookCommands.ts` 没给 `browserPreview`）。
- 同伴命令 `list_peers` / `send_peer_message` / `spawn_member` 只有 HTTP 入口，CLI 没包装；它们是同一 folder 内会话间的横向协调，免登录（契约里的 `VelarHookLocalCommandKinds`），`spawn_member` 会先弹气泡征求用户批准。
