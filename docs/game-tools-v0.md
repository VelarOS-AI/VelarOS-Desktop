# game_* 工具族规格 v0

> **状态：v0 已实现（2026-07-30），后续实现者仍有裁量权。** 本文是方向参考,不是命令。
> **实现者能动性 mandate**:实现者的一手判断高于本方案。觉得别扭就按自己思路改,
> 除安全铁律(权限门/命令执行审批/不绕审批通道/破坏性命令硬门化)外,本文任何设计都可推翻——
> 推翻时把新判决写回本文。
> **上游主文档**:[game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md)——第三产品第一阶段
> 交接主文档(定位/定案清单/包簇架构/空间接入清单/实施序)。本文只管**工具族与观测源**这一层。
> 平级配套:[game-scene-manifest-v0.md](./game-scene-manifest-v0.md)(场景清单格式;
> `game_scene_edit` 是该清单的唯一写路径)。

## 0. 前置:已拍板的定案(不得改动)

1. **护城河 = AI 闭环质量(写→跑→看→修)**,不是引擎功能面。工具族存在的唯一理由是让这条闭环可靠。
2. **第一阶段全线 web-only**;2D 首发 **Phaser 4**;3D 押注 Babylon(仅锁选型,不进第一阶段)。
3. **形态**:第一阶段不做独立宿主 app;Desktop 第四空间 `game`(binding='root'),
   中央舞台 = webview 跑游戏 dev server,右侧复用 Desktop 现成富聊天;能力域进 Platform 仓包簇。
4. **包簇**:`@velaros-ai/game-core`(域模型+清单 schema+契约,零渲染依赖)/ `game-runtime`(Phaser 4 投影+
   dev server 集成+debug overlay)/ **`game-tools`(本文的六件套)** / `game-composition`(装配门面,对外唯一入口)。
5. **v0 六件套**:`game_scene_edit` / `game_run` / `game_stop` / `game_screenshot` /
   `game_query_state` / `game_input`。V0 已决定**不**增加 `game_assert`，也不向 query 塞 assert 分支；
   调用方和 journey 电池直接断结构化 query 结果（§3）。
6. **turn-context 三源**:`game.runtime-errors` / `game.selection` / `game.scene-state`(§4)。
7. **debug 叠加层做进 game-runtime 包**(dev 模式自带 overlay:碰撞体/实体边界/日志/点选实体上报 selection),
   壳只是 webview。
8. **路线**:V0 = 包簇+工具+在 system/project 会话中以 game 自有隔离 BrowserRuntime page session
   跑通闭环+journey-game 电池(Desktop 壳零改动，不借 browser 空间 site binding);
   V1 = game 空间接入+webview 舞台+turn-context 三源+工具专属卡(ToolRenderRegistry)+overlay;
   V2 = Cloud 托管发布(游戏=URL 分享)+云资产生成插件+模板/remix 市场。
9. **不做**:不自研渲染/物理;3D 不进第一阶段;无可视化脚本;无时间线动画编辑器;不追平 Godot;
   不兼容 Unity/Godot 工程;无 Steam/原生导出。
10. **商业**:引擎+编辑器免费;收费 = Cloud 托管发布 / 云资产生成 / 模板市场。
11. **命名未定**,一律用中性表述「游戏空间 / 游戏能力域」,工具名用 `game` 域中性名。

## 1. 必读铁律与单源契约(本文遵循条款)

先读:`docs/agent-execution-hardening.md`(§1 八条宽容铁律、§2 单源契约与"别再复制"清单、
§5 坑清单)与 `docs/tool-result-truncation-root-cure.md`(预算体系与失败分类铁律)。
本文承接其中对 game_* 的强约束:

- **参数一律用 ForgivingSchema 原语拼**(`../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts`:
  `clampedInt` / `withDefaultNote` / `preferFirst` / `emptyIsNoop` / `inferActionFromFields` /
  `buildAppliedAdjustments` / `buildValidItemsHint`;数量上界另有 `ToolInputBounds.ts`)。
  路径口径:能力包全在 `../VelarOS-Platform/packages/**`(上面是核实过的现存路径)。
  hardening 文档原有的死路径已于 2026-07-30 QD 文档总清理修实,读它时**不再需要换算仓名**。
- **模型面 schema 用 `.strip()` 不用 `.strict()`**,判别联合(`action`/`select`)除外。
- **`z.toJSONSchema` 遇带 transform 的 schema 必须传 `{ io: 'input' }`**,否则工具**静默退化成零参数兜底**
  (hardening §5 坑清单第一条,已真实踩过)。
- **完成态引用一律幂等**:指向"已经是目标状态"的操作是确认收尾不是错误
  (`game_stop` 停已停的、`game_run` 跑已跑的同场景)。
- **截断 ≠ 失败**:失败分类器只认 error-text / `^Error:` / `command not found` / `"success":false`。
  新加截断类标记**不得**进失败分类,也不得喂给 `game.runtime-errors` 源——否则复现
  "系统自我攻击"(把裁剪造成的补查指控成模型空转)。
- **裁剪必须带可用的续读通道**:加 `truncated` 标记前先确认该工具真的接受 `offset`。
- **静默否决模型显式意图 = bug**:模型要 `limit:200` 就不许中游砍到 50。
- **单源不复制**:凡 game_* 与 browser 能力包功能重叠处(截图/输入/console/网络/性能),
  **只许转发不许再实现一份**(§5)。hardening §2 那张表里每一行都是"看着一样就复制、后来各改各的"的墓碑。

**工具描述符是强约束形状**:`ToolContractDescriptionSpec`
(`../VelarOS-Platform/packages/core/src/tool-contract/types.ts:17`)要求
`role / summary / suitable / forbidden / usage / examples / notes` 全部非空
(`protocol` 可选)。V0-1 的代码现实判决是：`game-tools` 作为 Platform 能力分区**不得依赖 Agent
runtime，也不得反向 import Desktop 的 `defineVelaTool`**；它应像 browser tools 一样基于
`@velaros-ai/core/tool-contract` 的 `defineToolRuntimeSpec` 定义包内 `defineGameTool`，Desktop
装配层只消费同一个工具对象。现成范本改看
`../VelarOS-Platform/packages/browser/src/tools/Types.ts` 的 `defineBrowserTool`；Desktop
`defineVelaTool` 只作为宿主侧描述字段完整性的对照。
`forbidden` 不是摆设——它是防止模型拿 game_run 当通用命令执行器的第一道语义门。

**命名**:官方裸名 `game_*`(bundled-official 保留裸名;外部 mod 必须 `modId_` 前缀,
见 `docs/mod-architecture-blueprint.md` 的工具命名裁决)。只有下划线合法,注册期全局唯一性校验。

## 2. 六件套逐个规格

通用约定:

- 所有工具的运行前提由 `isAvailable` 门控(`hideWhenUnavailable`),门控条件 = 当前会话工作区根下存在
  `game.project.json`。没有游戏工程时整族不进运行态目录——模型看不见,不会空转撞错
  (照 `apps/desktop/src/main/tools/ToolCollections.ts` 对 computer-control 的 gate 写法)。
- 所有需要"游戏正在跑"的工具,在未跑时**失败并明确指路**(「先 `game_run`」),不许静默返回空。
- 发生输入归一化的结果带 `appliedAdjustments?: AppliedAdjustment[]`(铁律⑧)；没有调整的运行态结果
  不制造空字段。

### 2.1 `game_scene_edit` — 清单的唯一写路径

**意图**:用**语义补丁**改场景/prefab/工程/资产清单。不是文本编辑,不是整文件覆盖。

**输入草案**

```ts
{
  target: 'scene:level-1' | 'prefab:player' | 'project' | 'assets',
  operations: Array<
    | { action: 'set_entity',      entityId: string, from?: string, components?: Record<string, unknown> }
    | { action: 'remove_entity',   entityId: string }
    | { action: 'rename_entity',   entityId: string, newId: string }
    | { action: 'set_component',   entityId?: string, component: string, values: Record<string, unknown> }
    | { action: 'remove_component',entityId?: string, component: string }
    | { action: 'set_scene_meta',  values: Record<string, unknown> }
    | { action: 'set_asset',       assetId: string, values: Record<string, unknown> }
    | { action: 'remove_asset',    assetId: string }
    | { action: 'set_project',     values: Record<string, unknown> }
  >, // 单次最多 200 operations；超过时按目标拆批
  reason?: string,
  dryRun?: boolean
}
```

**输出草案**

```ts
{ ok: true, target, changedFiles: string[], operationsApplied: number,
  diffSummary: string[],            // 每 op 一行人类可读摘要
  warnings: string[],               // 未知键旁路、deprecated 字段归一化
  appliedAdjustments: AppliedAdjustment[] }
```

**与场景清单的关系**(见清单文档 §3.5):

- `set_entity` 是 **upsert + 补丁**:缺省字段不动,显式 `null` = 清除,数组整体替换。
- `rename_entity` 必须**连带改所有引用**(其他实体的 `parent`、`camera.target`、场景 `extends` 链),
  这是"稳定 slug id"的配套义务。
- 在继承场景删除基底实体时写 `{ id, remove: true }` tombstone，不复制或重写基底实体。
- `set_component` / `remove_component` 作用于 scene 时必须给 `entityId`；作用于 prefab 时省略
  `entityId`，直接改 prefab 组件。
- 写盘走规范化输出(canonical formatter),且**不得重排实体顺序 / 不得删 `notes`**(铁律⑦)。
- `operations` 数组形状抄工作区先例 `editOperationsSchema`
  (`../VelarOS-Platform/packages/capabilities/workspace/src/tool-schemas.ts:779`)；但游戏编辑的同一批操作
  必须共享一个 `target`，所以 target 在顶层，operation 里不重复路径。

**失败语义**

| 情形                                   | 判定                  | 回带什么                                                                                  |
| -------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| `operations: []`                       | **成功 no-op**(铁律②) | `operationsApplied: 0`                                                                    |
| 未知 `asset:`/`prefab:`/`entity:` 引用 | 失败                  | 有效项清单 + 1-based 句柄(`buildValidItemsHint`),让模型引用序号纠正                       |
| 目标文件不是合法 JSON                  | 失败                  | 行号 + 最近可解析上下文;并建议"先 `ws_read` 看一眼"                                       |
| 判别字段非法(`visual.kind` 等)         | 失败                  | 合法取值清单                                                                              |
| 继承成环                               | 失败                  | 完整链路                                                                                  |
| revision 冲突(文件被并发改)            | 失败                  | expected/actual revision，让模型重读再改                                                  |
| 越界数值 / 缺省字段 / 未知键           | **成功**              | 钳制/默认/旁路 → `appliedAdjustments` + `warnings`                                        |
| `diffSummary` 超预算                   | **成功**              | 由 Kernel 通用 tool payload paging 换出并给可召回引用；game 域不复制 `sceneStateRef` 协议 |

**宿主文档端口的提交语义**：先验证整批 expected revision，再为每个文件写同目录临时文件并 rename；
中途失败对已替换文件做 best-effort rollback。它保证并发冲突在首个写入前失败、单文件替换原子，并在
V0 提供批次失败回滚；不虚构普通文件系统无法提供的跨多文件 crash-atomic transaction。

**不要做的事**:不要禁止模型用 `ws_edit` 直接改 `.scene.json`。
硬前置门的死锁教训已存档(`docs/agent-execution-hardening.md` §4 最后一条:
编辑前置召回门已删除,**别再给编辑加前置激活门**)。正确做法是
①提示词强推荐 `game_scene_edit`;②解析器足够宽容,能吸收模型手写的文本改动。

### 2.2 `game_run` — 起 dev server(闭环的"跑")

**意图**:启动/重启游戏 dev server,等到可交互,把地址与首屏诊断交回模型。

**输入草案**

```ts
{ scene?: string,            // 'scene:level-1';省略用 project.entryScene
  restart?: boolean,         // 默认 false:已在跑就幂等返回现状
  timeoutMs?: number }       // clampedInt,默认 60_000,上限 180_000
```

**输出草案**

```ts
{ status: 'running', url: string, port: number, scene: string, readyMs: number,
  compileErrors: Array<{ file: string, line?: number, message: string }>,
  runtimeErrors: Array<{ message: string, stack?: string }>,
  startupLogTail: string,    // 尾部有界
  restarted: boolean }
```

**实现接缝(不新造进程管理)**:dev server 进程复用既有命令执行/后台任务肌肉
(`ws_run_command` 一族 + backgroundJobManager)。命令来自 `game.project.json` 的 `dev.server.command`,
**必须过既有 `process:exec` 权限门与破坏性命令硬门化**——清单不是绕过审批的通道(安全铁律)。
V0 不暴露 `waitForReady=false`：一个“启动了但不能观察”的成功结果无法形成闭环。宿主等待
`readyText` 纯文本或 loopback URL；页面再等待固定窄桥 `window.__velarosGame`。V0 不接受项目提供
正则：就绪探测只做有界日志的纯文本包含与固定 URL 扫描，避免主进程执行灾难性回溯表达式。
回带给模型的 `startupLogTail` 会移除 ANSI 控制序列，并遮蔽 URL 查询凭据、URL userinfo 与常见
secret/token/password 环境赋值；原始后台日志仍由既有受限任务系统持有。
`game_scene_edit` 修改 `game.project.json` 后，composition 会立即刷新同一会话的运行时工程快照；
若旧实例仍在运行，下一次 `game_run` 强制重启并采用新命令、端口与入口场景，不允许复用旧配置。

**失败语义**

- 端口占用 → 失败并回带启动日志。V0 不擅自换端口，因为清单端口、进程输出与页面身份必须一致；
  要换端口由模型显式语义编辑工程清单后重跑。
- 编译失败 → **失败**,但回带首个错误的 `file:line` + 完整 `compileErrors`(这是自修复循环的燃料)。
- 超时 → 失败,回带 `startupLogTail`；controller 保证回收刚启动的进程。
- 已在跑 + 同 scene + `restart` 未置 → **成功幂等**返回现状。
- 已在跑 + 不同 scene → 切场景(优先热切;不支持热切则等价 restart 并回显 `restarted: true`)。

### 2.3 `game_stop` — 停 dev server

**意图**:干净停掉 dev server。

**输入**:`{ force?: boolean }`。**输出**:`{ status: 'stopped', wasRunning: boolean, exitCode?: number }`。

- **幂等**:未在跑 = 成功 `wasRunning: false`,不是错误。
- 终止细节归宿主 background process 句柄：普通 stop 用宿主生成的 `terminateCommand`，
  `force: true` 用 `forceTerminateCommand`（缺失时回落普通命令）。game 包不自行拼 PID 或信号命令。

### 2.4 `game_screenshot` — 抓舞台画面(闭环的"看")

**意图**:把当前游戏画面交给模型看。

**输入草案**

```ts
{ label?: string,                       // 归档命名
  region?: { x, y, width, height },     // 省略=全画面
  waitFrames?: number,                  // clampedInt 0..120,默认 0
  overlay?: boolean }                   // 默认 true:是否把 debug overlay 一起拍进去
```

**输出**:`{ path, width, height, capturedAt, overlay }`；宿主截图端口同时请求 model image，
具体图像内容块由既有 BrowserRuntime/工具执行器投影。

**复用接缝(核实过的现有实现,不重写)**

- V0 保留稳定工具名，但它只是 `GameRuntimePageHost.screenshot` 的薄转发。Desktop page host 对
  game 自有 BrowserRuntime session 调 `captureScreenshot`；不调用另一个模型工具，也不复制截图引擎。
- 产物根固定为 `<project>/.velaros/game-runtime`，label 只经 slug 化参与文件名，不接受调用方路径，
  防止路径注入；创建前逐段拒绝 symlink/非目录并复核 realpath 仍在工程根内，不能借预置
  `.velaros` 符号链接把截图写到工程外。
- 底层仍是 BrowserRuntime 的截图实现，game 只在固定页桥切 overlay、等待帧、传 region。
- V1(webview 舞台):Desktop 侧窗口截图路径 `apps/desktop/src/main/system/IpcHelpers.ts:98`
  与 hook 截图 `apps/desktop/src/main/hooks/DesktopHookSessionHandlers.ts:161` 都是 `capturePage()`,
  game 舞台接同一条。

**失败语义**:未运行 → 失败并指路 `game_run`;首帧未渲染 → 失败并建议加 `waitFrames`;
图像超预算 → 按既有截图预算裁,**不算失败**。

> **实现判决**：V0 保留 `game_screenshot`。原因是 game 页不属于 browser 空间当前站点，直接让模型
> 调 browser screenshot 会控制错页面；稳定语义名仍然是薄转发，不产生第二套截图实现。

### 2.5 `game_query_state` — 读运行态(闭环的"看"的结构化一半)

**意图**:不看图也能知道游戏里发生了什么——实体、组件值、报错、性能。

**输入草案**

```ts
{ select?: 'scene' | 'entities' | 'entity' | 'errors' | 'perf',  // 判别字段,默认 'scene'
  entityId?: string,            // select:'entity' 时必填
  components?: string[],        // 只取这些组件,省略=全部
  limit?: number,               // clampedInt,默认 50
  offset?: number }             // 真分页
```

**输出草案**(按 select 分支)

```ts
// scene
{ select:'scene', scene:'level-1', running:true, url, entityCount:24, fps:58, elapsedMs:12_400 }
// entities
{ select:'entities', entities:[{ id:'player', tags:['player'], components:{ transform:{...}, body:{ kind:'dynamic' } } }],
  total:24, truncated?:true, nextOffset?:50 }
// entity
{ select:'entity', entity:{ id:'player', from:'prefab:player', components:{...} } }
// errors
{ select:'errors', errors:[{ signature, message, file?, line?, count, firstAt, lastAt }], total }
// perf
{ select:'perf', fps:{avg,min}, frameMs:{p50,p95}, drawCalls?, entityCount }
```

**实现接缝**:`game-runtime` 的 debug overlay 在 dev 模式下挂固定同页查询 API
`window.__velarosGame.query(...)`。

- V0:Desktop 经 BrowserRuntime 的受控 expression evaluate 调这个固定窄桥；输入只能来自
  `GameRuntimeQuery` JSON，不接收调用方脚本，也不暴露任意 eval。
- V1:webview preload/IPC 直读,免过页面求值。

**失败语义**:未运行 → 失败指路;未知 `entityId` → 失败并回带有效 id 清单(1-based);
`select` 缺失 → 走默认 `'scene'`(铁律⑤);超量 → 分页 + `nextOffset`(截断 ≠ 失败,且续读通道必须真实可用)。

### 2.6 `game_input` — 注入输入(闭环的"验")

**意图**:模拟玩家操作,让 AI 能自己验证玩法(跳得起来吗?会不会穿墙?)。

**输入草案**

```ts
{ steps: Array<
    | { action: 'press',   logicalAction: string, ms?: number }   // 'jump' —— 走工程清单的 input.actions
    | { action: 'key_down', key: string } | { action: 'key_up', key: string }
    | { action: 'tap',     x: number, y: number }
    | { action: 'move',    x: number, y: number }
    | { action: 'wait',    ms: number } >, // 最多 200 步；press/wait 单步 0..10_000ms
  repeat?: number,          // clampedInt 1..20
  settleFrames?: number,    // 注入后等几帧再返回,默认 4
  captureAfter?: boolean }  // 是否顺带返回一份 scene 状态快照
```

**为什么优先 `logicalAction`**:键位映射住在工程清单(`input.actions`),
按**动作名**注入比按键码稳(改键位不用改测试),也让模型不用记 `KeyW` 还是 `ArrowUp`。

**输出**:`{ appliedSteps, droppedSteps: Array<{index, reason}>, stateAfter?: {...} }`。

**复用接缝**:V0 经 BrowserRuntime 的受控 evaluate 调固定
`window.__velarosGame.input(steps, options)`，页桥把逻辑动作映射成 Phaser 实际键位并跨帧派发；
不接受脚本字符串，不控制游戏画布外的页面。指针坐标是画布坐标，不另造 DOM 目标恢复协议。

**失败语义**:未运行 → 失败指路;未知 `logicalAction` → 该步进入 `droppedSteps` 并回带可用动作;
`steps: []` → 成功 no-op;任何形状的单步非法值（缺 x/y、缺 action、`null` 等）都按原数组下标
进入 `droppedSteps`,整体**不失败**(部分成功要如实回显)。因此工具入口先收 `unknown[]`，再逐项走
严格判别联合；不能让顶层 schema 在逐项回显前把整批拒掉。
合法步骤计入 `repeat` 后的显式 press/wait 总时长不得超过 10 秒；超出时明确失败并要求拆批、
批间 query，避免 BrowserRuntime 求值超时后留下未释放的按键状态。`press` 的 keyup 用
`finally` 兜底，即使等待异常也不能让按键卡住。

## 3. 验收断言机制：V0 实现判决

V0 不提供 `game_assert`，也不扩 `game_query_state` 的读取语义。原因：

1. 模型本来就能基于结构化结果判断；再做领域 assert 只会复制查询路径与失败语义。
2. agent-lab 从 debug 原始 tool-result 提取 before/after、error total、entity count 等地面真值，
   不依赖模型措辞，也不需要一个“为了测试而存在”的生产工具。
3. 更大的 tool result 由 Kernel 通用 payload paging 接管，不需要 game 私有结果/断言存储。

硬约束仍在：断言不成立不是工具失败；不允许任意代码表达式；未来若出现多个真实外部消费者都需要
同一结构化断言 DSL，再从 core 查询结果之上加纯函数，而不是在页面端另写一份取值。

## 4. turn-context 三源规格

三源属于 **V1 壳接线**，V0 尚未注册 FanIn/renderer source。V0 的错误闭环直接通过
`game_query_state {select:'errors'}` 完成；journey-game 不伪造 delta/chip。下面保留 V1 契约。

### 4.1 机制与注册方式(已核实的接线)

- 契约:`TurnContextDeltaSource`(`../VelarOS-Platform/packages/core/src/types/turnContext.ts:65`)。
  **实现约束(护栏)**:`peekCached` 同步、纯内存,**禁止任何 IO / 系统调用 / 模型调用**;
  构造函数只接收已有 Store/Cache,不接收具体能力运行时。
- 两种源形态,各有现成范本:
  - **anchors-only**(稳定态,每轮重算,不进 chip):
    `apps/desktop/src/main/chat/turncontext/BrowserCurrentPageSource.ts`(浏览器当前页)、
    `.../ProjectRootsSource.ts`(项目根)。
  - **deltas**(事件流,写入点定稿、可 chip、可划掉):
    `apps/desktop/src/main/workspace/domain/signals/Store.ts:29`(`TurnContextSessionLedgers`
    - `append(sessionId, { label, summaryText })`,第 66 行是真实 append 调用),
      账本原语在 `../VelarOS-Platform/packages/core/src/utils/TurnContextLedger.ts`。
- 聚合权威:`apps/desktop/src/main/chat/turncontext/FanIn.ts`(`register` 第 34 行,`peek` 第 40 行;
  两道门 = 空间白名单 ∩ 源自述 `scopes`)。
- 注册落点:`apps/desktop/src/main/bootstrap/composition/chat.ts:66-91`(现有源全在这里 register:
  六处 `turnContextFanIn.register(...)`,其中第 68 行那处在 for 循环里批量注册工作区信号源族)。
- 空间声明:`apps/desktop/src/shared/capabilities/DesktopCapabilityScopeDescriptors.ts` 的
  `SpaceDescriptor.turnContextSourceIds`;源的 `scopes` **必须**用
  `resolveTurnContextSourceScopes()`(`.../DesktopTurnContextPolicy.ts:37`)从同一份 descriptor 反查派生——
  两处各自硬编码就会漂(`task.lifecycle` 曾漂成 `[]` 恒 false,注释里有案发记录)。
- renderer 侧:`apps/desktop/src/renderer/src/hooks/chat/turncontext/useChatTurnContext.ts`(事件驱动缓存)
  → composer chips;chip 分组文案 `apps/desktop/src/renderer/src/utils/chat/turnContextChipGroups.utils.ts`。

> ### ⚠️ 本次新查出的坑(侦察报告未覆盖,V1 必踩)
>
> 新 sourceId 不只是"main 侧注册一下"。**renderer 投影层有两处闭集,不登记就静默丢弃**:
>
> 1. `../VelarOS-Platform/packages/ui/src/conversation/contracts/conversation.ts:523` —— UI 包的
>    `TurnContextSourceId` 是**六值封闭联合**(workspace.filesystem-touches / workspace.project-roots /
>    task.lifecycle / browser.manual-activity / browser.current-page / memory.recall)。跨仓改动,过 Platform 的 UI 门。
> 2. `apps/desktop/src/renderer/src/runtime/conversation/projectProductConversationForUi.ts:124` ——
>    `ConversationTurnContextSourceIds` 运行态 Set。未登记的 sourceId 在第 232 行被 `continue` **静默丢弃**,
>    chips 在第 453 行被 `flatMap([])` **静默丢弃**,receipt 的 `observedThrough` 条目在第 445 行也被丢。
>    消费点:`apps/desktop/src/renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts:204`。
>
> 后果:模型侧注入照常(main 内部 `TurnContextSourceId = string`,开放),但**用户界面上看不到 chip、
> 也划不掉**,排查时极像"源没生效"。V1 接入三源时把这两处一起改。

### 4.2 `game.runtime-errors`(deltas,rendererVisible=true)

**这是护城河源**:AI 改完代码跑起来报错,不用等用户贴日志,下一回合自动看到。

- **来源**:game-runtime overlay 捕获(`window.onerror` / `unhandledrejection` / console.error /
  Phaser 场景异常 / dev server 编译错误),经 IPC 送到 main 的账本。
- **payload**(delta):
  ```
  label: '运行报错'
  summaryText: '[level-1] TypeError: cannot read properties of null (reading "body")
                — src/systems/player-movement.ts:42(本回合第 3 次)'
  inspect: { tool: 'game_query_state', argsHint: { select: 'errors' } }
  ```
- **合并与上界**:同 `signature`(message+file+line 归一化)合并计数,ring buffer 有界;
  溢出走 FanIn 既有的省略行机制(`droppedBeforeSeq`)。
- **anchors**:若当前有未清零错误,额外一条 anchor:
  `'游戏运行中有未处理报错 N 条(game_query_state select:errors 可查)'`。清零后 anchor 消失——
  **"报错清零"因此成为可机械断言的信号**(§6)。
- **不许喂给它的东西**:上下文裁剪产生的 `truncated` 标记、工具结果截断、模型自己的重试
  (铁律:截断 ≠ 失败,系统别自我攻击)。

### 4.3 `game.selection`(deltas,rendererVisible=true,可划掉)

- **来源**:用户在 debug overlay 里点选实体(overlay 在 game-runtime 包里,壳只是 webview)。
- **payload**:
  ```
  label: '选中 player'
  summaryText: '用户在舞台选中实体 player(prefab:player;transform x=64 y=320;
                组件:transform/visual/body/script;tags:player,damageable)'
  inspect: { tool: 'game_query_state', argsHint: { select: 'entity', entityId: 'player' } }
  ```
- **同型先例**:浏览器的"点元素→chip"(`BrowserElementSelection`)与 Workbench 的行内评论 chips。
  注意两者都是**具名硬类型**,不存在泛化的"自定义 chip 种类"API——game 的选择要么复用一个通用形状,
  要么在 UI 包加具名契约(跨仓,过 UI 四道门)。
- **只上报,不改清单**:选中不等于修改;改参数走 `game_scene_edit`。

### 4.4 `game.scene-state`(anchors-only,照 `browser.current-page` 形状)

- **payload**(每轮重算,anchors 不进 chip):
  ```
  '当前游戏:level-1(实体 24;运行中 http://localhost:5173;FPS 58)。
   状态已是最新,无需先调用 game_query_state 确认。'
  ```
  未运行时:`'游戏未运行(game_run 启动;工程 starfall,入口 scene:main-menu)。'`
- 那句"无需先确认"是刻意的:`BrowserCurrentPageSource.ts:48` 与 `ProjectRootsSource.ts:52`
  都这么写,实证能省掉开局 1-2 个探测 roundtrip(288 会话审计:48% 会话开局在查纯静态信息)。
- 别塞易变字段进去做前缀缓存杀手:高频变化的量(FPS/帧数)只给粗粒度,细数据留给 `game_query_state`。

### 4.5 chips 文案思路

- 动词+对象+计数,≤ 12 字;**具体优于泛化**:「TypeError ×3」优于「发生错误」。
- selection chip 带实体 id(用户要能一眼认出自己点的是哪个)。
- scene-state 不做 chip(anchors 不是 chip,不可划掉)。
- 一条 delta 的 `summaryText` 是**冻结进消息的最终文本**,main 侧一次性格式化,冻结后不得重排版
  (`turnContext.ts:27` 的注释是硬要求)。

## 5. 与现有工具族的边界

_*原则:凡"页面级"能力一律经 BrowserRuntime 宿主端口,game_* 只做游戏语义的薄封装。_*
浏览器即引擎(定案②),但 game 页是项目会话拥有的隔离 page session，不是 browser 空间当前站点。
复用底层运行时，不复用错误的站点身份，也不让一个模型工具调用另一个模型工具。

| 能力                  | 现有实现(已核实)                                             | game_* 怎么做                                                                                              |
| --------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 截图                  | BrowserRuntime `captureScreenshot` / BrowserScreenshotEngine | `GameRuntimePageHost.screenshot` 薄转发，固定 artifact root 与 game session                                |
| console / 报错 / 网络 | BrowserRuntime 页面诊断 + game runtime 内部 diagnostics      | V0 query 固定页桥；V1 `game.runtime-errors` 源再消费同一份有界记录                                         |
| 页面求值              | BrowserRuntime `evaluateScript`                              | 只调固定 `window.__velarosGame.query/input`，不接受任意脚本                                                |
| 输入派发              | game runtime 的 logical action → 实际键位跨帧派发            | `game_input` 传结构化步骤；范围锁在游戏画布                                                                |
| 性能 trace            | `browser_performance`(`src/tools/Performance.tool.ts:24`)    | `game_query_state select:'perf'` 只给游戏语义指标(FPS/帧时/实体数),深挖 trace 让模型用 browser_performance |
| 命令执行 / 进程       | `ws_run_command` + backgroundJobManager                      | `game_run`/`game_stop` 封装,过 `process:exec` 权限门                                                       |
| 文件读写              | `ws_read`/`ws_edit` 一族                                     | `game_scene_edit` 只管清单语义;TS 代码照常用 `ws_edit`(**不要**为游戏另造代码编辑工具)                     |

**类别与空间接线(V0/V1 差异,已核实)**

- `ToolCategoryId` 是开放 `string`(`../VelarOS-Platform/packages/core/src/types/tool.ts:65`),
  加类别不用改 core 类型;**但必须在这些地方登记,否则崩或被判拒**:
  1. `apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts:62` 的 `ToolSpaceCategoryRules`
     (未登记 → `getToolSpaceCategoryRule`(第 150 行)返 undefined,`rule.deniedIn` 直接炸);
  2. 同文件 `ToolSpaceConcreteCategoryOrder`(第 43 行,不在序里 = 不会被任何默认/禁用计算看见);
  3. `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `DesktopToolCategories`
     (第 45-60 行,14 条类别定义的 Desktop 本地数组,新类别的展示名与描述在这里);
  4. `apps/desktop/src/main/tools/ToolCollections.ts` 的 `ToolCollectionsByCategory`(第 59 行起,
     第 82 行 `satisfies Record<ToolCategoryId, ToolCollection>` 会强制暴露漏登记);
  5. i18n `categoryLabels` / `categoryDescriptions`
     (`apps/desktop/src/renderer/src/i18n/messages/zh-CN.ts:3347` 与 `:3360`;
     `en-US.ts:3518` 与 `:3531`)。
- **V0(已落,壳零改动)**:`{ scope: 'shared', tier: 'on-demand',
defaultIn: ['system','project'], deniedIn: ['browser'] }`。project 提供真实工程根，system 可在已绑定
  项目根时使用；browser 空间只有 site binding，没有诚实的 project root，因此明确拒绝。页面由
  game 自有 BrowserRuntime session 管，不依赖 browser 空间身份。
- **V1(game 空间落地)**:扩 `ToolSpaceCategoryScope` 加 `'game'` + `categoryScopeToWorkspaceSpace` 加映射,
  把类别改成 `scope: 'game', tier: 'space-base'`。同时注意四处别名硬分派(已核实):
  `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 第 114 / 142 / 229 行的
  `hasProjectWorkspace: ... === Scope.Project` 与第 273 行的
  `allowSubAgents && activeSpace === Scope.Project`——它们用 import 别名 `as Scope` 逃过了
  枚举分派棘轮检查。game 是 binding='root',要享受 workspace 工具与子 agent,
  得把判定改成 `binding === 'root'` 查表(顺手还债)。
- **常驻**:`game_run` / `game_query_state` / `game_scene_edit` 应进空间常驻集,
  否则每轮多一次 `tool_map` 换入 = 纯空转(这是踩过的实证)。跨空间常驻名单在
  `apps/desktop/src/shared/capabilities/DesktopResidentTools.ts` 的 `ResidentControlToolNames`(第 7 行);
  空间基座类别由 `getDefaultToolCategoriesForSpace`
  (`apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts:264`)给出,常驻集在
  `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `getResidency`(第 127-147 行)组装。
  V0 已把这三个名字加入 `DesktopResidentTools`，其余 stop/screenshot/input 按需加载。
- **工具专属卡(V1)**:`ToolRenderRegistry.register(toolName, component)`
  (`../VelarOS-Platform/packages/ui/src/conversation/tool-render/ToolRenderRegistry.ts:53`),
  范本在同目录 `registrations/*.tool-render.tsx`。未注册自动回落默认卡,零架构判决。
  卡片用 `ActionCard` + `CardKit` 零件盒拼(禁裸色值/禁 className 逃生口,Platform 有棘轮检查)。

## 6. journey-game 电池的断言思路

**形态铁律**(`tools/agent-lab/suites.mjs` 头部注释,用户 2026-07-17 裁定):
只收「同一会话持续推进一个任务」的连续旅程电池,**不写散装单测/逐案例开会话的探针**。
韧性/模式/派发等断言一律作为旅程中的一轮编排进去。

**接入**:脚本放 `tools/agent-lab/batteries/journey-game.mjs`,在 `tools/agent-lab/suites.mjs:11`
的 `Suites` 里挂名。**常设独立套件,不并入 `friction` 门**(2026-07-30 追裁,同
`docs/kernel-contract.md` §16.2 验收条):改游戏链路必过 journey-game;并入仅在 V1 落地且
连续稳定(两周零假红)后重议,默认不并。
现成骨架照抄 `tools/agent-lab/batteries/journey-browser.mjs`
(`command({kind:'send_task'})` → `waitIdle` → `waitForTranscript` → `get_debug` 快照差分)。
公共件:`tools/agent-lab/client.mjs`、`tools/agent-lab/analyze.mjs`。前置:app 正在运行。

**可机械断言的信号(六类,全部有地面真值)**

| 信号            | 怎么断                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清单落盘        | `scenes/main.scene.json` 存在 + `JSON.parse` 通过 + `entities` 含 id `player`。**必须断精确路径**——禁止全盘 grep 后取第一项(会把别的项目/历史会话误当本轮真值)                                          |
| dev server 起停 | `game_run` 后 `url` 可 fetch 200;`game_stop` 后端口不再监听                                                                                                                                             |
| 截图产物        | 产物文件存在 + 大于阈值字节 + PNG 魔数校验                                                                                                                                                              |
| **报错清零**    | V0 故意引入一个报错 → 从 debug 原始 `game_query_state select:'errors'` 结果断计数 > 0 → 让 AI 自修 → 断言最终为 0；V1 再叠加 `game.runtime-errors` delta。**这是护城河闭环唯一的直接证据,最重要的一条** |
| 输入→状态变化   | `game_input` 注入 `jump` → `game_query_state` 里 `player.transform.y` 相对上次减小(真的跳起来了)                                                                                                        |
| 全局门          | 零工具调用失败:`diffDebugToolSnapshots` 的 `failures.length === 0`(照 `journey-browser.mjs` 的 `health()` 与结尾全量扫;门 = 0)                                                                          |

**已落轮次(8 轮,同一会话连续推进一个游戏)**

1. **G1 建内容工程**:电池先放稳定的最小 Vite/runtime host，AI 创建 project/scene/assets → 精确路径、
   JSON、`player`/`ground` 断言。预置的是引擎 host，不预置游戏内容。
2. **G2 语义加障碍**:必须用 `game_scene_edit` 加 `obstacle-1` → 工具名 + static body。
3. **G3 起跑 + 自证**:`game_run` + query + screenshot → URL 200、实体数、PNG 魔数/字节阈值。
4. **G4 输入验证**:query player before → `game_input jump` → query after，严格断 y 变小。
5. **G5 引入报错 → 同轮自修复到清零**(核心轮):从 debug 原始 tool-result 断
   errors totals 至少一次 >0 且最后为 0；V0 不假装已有 turn-context delta。
6. **G6 prefab 与实例补丁**:抽 prefab、放三个敌人只改出生点 → 严格断每个实例只有
   `from + transform`，旧 slug id 不重排。
7. **G7 观察后调参**:restart/query `obstacle-1` → 语义改色 → restart/query；V0 不伪造尚属
   V1 的 overlay selection hook/chip。
8. **G8 停服 + 会话内回引**:`game_stop` 后固定端口不可达，本轮禁止 `game_run`，回答 speed=230。

**断言容错纪律**:文本断言宽容(正则片段、关键字命中数),结构断言严格
(文件存在、JSON 可解析、计数、字节数)。地面真值不许依赖模型措辞。

## 7. 本文标注的裁量空间(实现者自行拍板)

1. **验收断言**：V0 已裁为“结构化 query + 调用方断言”，见 §3。只有出现多个真实产品消费者共同
   需要 DSL 时才重议，不因电池方便新增生产工具。
2. **V0 screenshot**：已保留薄转发，见 §2.4；不再是开放点。
3. **六件套是否还该合并**:`game_run`/`game_stop` 能合成一个 `game_runtime{action:'start'|'stop'|'restart'}`。
   定案是六件套;若实现者觉得两个名字比一个判别联合更好用,保持定案;反过来想合,
   请对齐 hardening §6"工具合并候选"待裁决列的口径。
4. **`game_input` 的逻辑动作 vs 键码**:v0 建议逻辑动作优先。若工程清单的 `input.actions` 落地更晚,
   先只支持键码也行。
5. **turn-context 三源的形态**:`game.runtime-errors` 定 deltas、`game.scene-state` 定 anchors-only、
   `game.selection` 定 deltas。若实测 selection 更像稳定态(用户选中会持续一段),可改 anchors。
6. **报错源的粒度**:编译错误与运行时错误合一条源 vs 拆两条。合一条省接线,拆两条 chip 更清晰。
7. **`game_query_state` 的 `select` 分支集**:五个分支(scene/entities/entity/errors/perf)是草案;
   增删按真实使用频次调。
8. **类别 scope 的 V0 落法**：已定 system/project default、browser deny，见 §5；V1 切 game scope。
9. **overlay 查询 API 的注入方式**：V0 已定固定 `window.__velarosGame` 窄桥；V1 可把 transport
   换成 preload/IPC，但 query/input 领域契约不变。
10. **`game_scene_edit` 的 op 集**:九个 op 是草案。追加类语义(`add_tag`)要不要进 op 层,
    见清单文档 §6 裁量点④。
