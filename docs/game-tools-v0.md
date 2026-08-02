# game:* 工具族规格 v0

> **状态：v0 已实现（2026-07-30），后续实现者仍有裁量权。** 本文是方向参考,不是命令。
> **实现者能动性 mandate**:实现者的一手判断高于本方案。觉得别扭就按自己思路改,
> 除安全铁律(权限门/命令执行审批/不绕审批通道/破坏性命令硬门化)外,本文任何设计都可推翻——
> 推翻时把新判决写回本文。
> **上游主文档**:[game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md)——第三产品第一阶段
> 交接主文档(定位/定案清单/包簇架构/空间接入清单/实施序)。本文只管**工具族与观测源**这一层。
> 平级配套:[game-scene-manifest-v0.md](./game-scene-manifest-v0.md)(场景清单格式;
> `game:scene_edit` 是该清单的唯一写路径)。

## 0. 前置:已拍板的定案(不得改动)

1. **护城河 = AI 闭环质量(写→跑→看→修)**,不是引擎功能面。工具族存在的唯一理由是让这条闭环可靠。
2. **第一阶段全线 web-only**;2D 首发 **Phaser 4**;3D 押注 Babylon(仅锁选型,不进第一阶段)。
3. **形态**:第一阶段不做独立宿主 app;Desktop 第四空间 `game`(binding='root'),
   中央舞台 = webview 跑游戏 dev server,右侧复用 Desktop 现成富聊天;能力域进 Platform 仓包簇。
4. **能力包**:`@velaros-ai/game/contracts`(跨运行时身份与窄契约)/ `game-core`(域模型+清单 schema,
   零渲染依赖)/ `game-runtime`(Phaser 4 投影+dev server 集成+debug overlay)/
   **`game-tools`(本文的六件套)**；宿主按需从 `game-composition/mod` 与
   `game-composition/turn-context` 装配，渲染器不得经 composition 取契约。
5. **v0 六件套**:`game:scene_edit` / `game:run` / `game:stop` / `game:screenshot` /
   `game:query_state` / `game:input`。V0 已决定**不**增加 `game:assert`，也不向 query 塞 assert 分支；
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
本文承接其中对 game:* 的强约束:

- **参数一律用 ForgivingSchema 原语拼**(`../VelarOS-Platform/packages/core/src/utils/ForgivingSchema.ts`:
  `clampedInt` / `withDefaultNote` / `preferFirst` / `emptyIsNoop` / `inferActionFromFields` /
  `buildAppliedAdjustments` / `buildValidItemsHint`;数量上界另有 `ToolInputBounds.ts`)。
  路径口径:能力包全在 `../VelarOS-Platform/packages/**`(上面是核实过的现存路径)。
  hardening 文档原有的死路径已于 2026-07-30 QD 文档总清理修实,读它时**不再需要换算仓名**。
- **模型面 schema 用 `.strip()` 不用 `.strict()`**,判别联合(`action`/`select`)除外。
- **`z.toJSONSchema` 遇带 transform 的 schema 必须传 `{ io: 'input' }`**,否则工具**静默退化成零参数兜底**
  (hardening §5 坑清单第一条,已真实踩过)。
- **完成态引用一律幂等**:指向"已经是目标状态"的操作是确认收尾不是错误
  (`game:stop` 停已停的、`game:run` 跑已跑的同场景)。
- **截断 ≠ 失败**:失败分类器只认 error-text / `^Error:` / `command not found` / `"success":false`。
  新加截断类标记**不得**进失败分类,也不得喂给 `game.runtime-errors` 源——否则复现
  "系统自我攻击"(把裁剪造成的补查指控成模型空转)。
- **裁剪必须带可用的续读通道**:加 `truncated` 标记前先确认该工具真的接受 `offset`。
- **静默否决模型显式意图 = bug**:模型要 `limit:200` 就不许中游砍到 50。
- **单源不复制**:凡 game:* 与 browser 能力包功能重叠处(截图/输入/console/网络/性能),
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
`forbidden` 不是摆设——它是防止模型拿 game:run 当通用命令执行器的第一道语义门。

**命名**:官方裸名 `game:*`(bundled-official 保留裸名;外部 mod 必须 `modId_` 前缀,
见 `docs/mod-architecture-blueprint.md` 的工具命名裁决)。只有下划线合法,注册期全局唯一性校验。

## 2. 六件套逐个规格

通用约定:

- 所有工具的运行前提由 `isAvailable` 门控(`hideWhenUnavailable`),门控条件 = 当前会话工作区根下存在
  `game.project.json`。没有游戏工程时整族不进运行态目录——模型看不见,不会空转撞错
  (照 `apps/desktop/src/main/tools/ToolCollections.ts` 对 computer-control 的 gate 写法)。
- 所有需要"游戏正在跑"的工具,在未跑时**失败并明确指路**(「先 `game:run`」),不许静默返回空。
- 发生输入归一化的结果带 `appliedAdjustments?: AppliedAdjustment[]`(铁律⑧)；没有调整的运行态结果
  不制造空字段。

### 2.1 `game:scene_edit` — 清单的唯一写路径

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
    | { action: 'set_extends',     extends: string | null }   // scene.extends / prefab.extends 的唯一写路径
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

- **闭集在每一层都是 upsert（2026-08 第六轮判决，真机第一手）**。`target` 本身也 upsert：
  `target: 'scene:main'` 时若该场景还不存在，本次调用把它建出来并登记进 `project.scenes`，
  工程还没有入口场景时一并设为 `entryScene`；prefab 同理。`set_project` 声明一条还不存在的
  scene / prefab / assets 路径，以及资产清单缺席，都按同一条判据自举，不再抛「找不到清单」。
  - **病灶**：改动前闭集是分家的——实体级 `set_entity` upsert、`set_asset` upsert、
    `set_project` 在空根上连工程带资产清单一起自举，**唯独文档级的 scene / prefab 不 upsert**，
    而闭集里又没有任何一个动作能新建场景。净效果是提示词推荐的语义 API **无法把空目录
    bootstrap 到可运行状态**（真机：21 次调用、工程里只有 `game.project.json` 与
    `assets/assets.json`、一个场景文件都没有），模型只能退回手写 JSON。
  - **为什么不加 `create_scene` 动作**：`set_` 本来就读作 upsert，闭集里已有三处这么做；
    加动作等于要求模型记住「先建后编」的仪式，而它恰恰是在**不知道要建**的时候撞墙。

- `set_entity` 是 **upsert + 补丁**:缺省字段不动,显式 `null` = 清除,数组整体替换。
- `rename_entity` 必须**连带改所有引用**(其他实体的 `parent`、`camera.target`、场景 `extends` 链),
  这是"稳定 slug id"的配套义务。
- 在继承场景删除基底实体时写 `{ id, remove: true }` tombstone，不复制或重写基底实体。
- `set_component` / `remove_component` 作用于 scene 时必须给 `entityId`；作用于 prefab 时省略
  `entityId`，直接改 prefab 组件。**scene 上的 `set_component` 对不存在的 `entityId` 是 upsert**
  （第七轮摊平：它与 `set_entity(components:{...})` 落盘逐字节相同，是闭集里最后一格没摊平的
  层级；顺带修好「在继承场景里改一个继承来的实体」——正解本来就是建一条本地覆盖）。
  `remove_component` 反过来仍要求实体已存在。
- **`GameManifestError.hint` 必须进 `message`**（第七轮，与 `startupLogTail` 同一条教训）：
  二十来个抛出点精心写的提示过去**一条都没到过模型手里**——`hint` 是只写字段，全仓唯一读者是
  包内单测，而工具错误通道送达的只有 `Error.message`。

### 2.1.1 四条不变量（第八轮定形三条；第十轮补 I4「不许 brick」；第十一轮两条原则收口落地）

第五轮 4 条 → 第六轮 5 条 → 第七轮 6 条，条数在涨，而且每一轮的修复都引入新回归。
把三轮的残留拆开看，**病根是同一个**：守卫写成了「对这次请求的谓词」（这一批里出现过什么动作？
这个 id 能不能从路径推出来？这条路径存不存在？），而要守的东西是「编辑前后状态之间的性质」。
谓词永远只覆盖它当初想到的那几种形状，所以每换一种打错方式就漏一格。本轮把三条守卫全部
改写成**状态不变量**，每条只在一个收口点执行。

> **第九轮（边界收口）**：四条残留全部是「这三条不变量在**边界**上的行为」，不是「守卫又漏了
> 一种形状」，所以一条不变量都没加、也没动三条的判据。改的是：I3 的采纳那一半够不着装载站点
> （装载期抛错把一次 id 冲突放大成整个工具族不可用）、I3 在路径轴上的投影没人守（同一路径两个
> 角色 → 同批重复写入被宿主整批拒）、以及两处**文字与实测不符**的口径（I3 的发现时机、
> `operations: []` 的规范化到底做了什么）。逐条判据写在 I3 那一节与下方的两处引用块里。

> **第十轮（唯一验收线＝不许 brick）**：I1–I3 一条没动。补的第四条守的是**另一个方向**——
> 前三条守「编辑不许把工程改坏」，而实测发现真正锁死会话的是反面：**工程已经坏了，于是所有
> 编辑都做不了**。加它不是「又漏了一种形状」，恰恰相反：它是**唯一一条不需要认识任何具体坏法**
> 的不变量。同轮补了闭集的 `set_extends`（见下）并结清第九轮登记的四条欠账。

> **第十一轮（两条原则，不加第五条不变量）**：对抗终验抓到的 5 条全部归到两条原则下，
> I1–I4 的判据一条没动，改的是**它们的落地**。
>
> **原则甲 · 一次编辑的报告，必须与它对磁盘做的事逐字对应。**
> 不许静默 no-op、不许静默挑一份、不许有没被报告的写入。「撒谎」比「抛错」坏——抛错模型还能
> 重试，撒谎它以为成了。实测过的三种撒谎形态：写盘保护把 `game.project.json` 挡掉而
> `set_project` 照回 `ok:true`（P0）；两份载体时按数组顺序挑第一份写（P2）；中途采纳的清单被
> canonical 重写却没有摘要行（P3）。
>
> **原则乙 · 拓扑只算一次。** 装载期与收尾期必须用同一份计算。两套规则算出两个拓扑，I4 的归因
> 判据就失去意义——它依赖 `diagnosisAtLoad` 忠实快照编辑前的拓扑（P1，见下方新版论证）。
> 这与第九轮③修 `documents` / `serializeWorkspace` 两处键法不同是同一条纪律。

**I4 · 一次编辑只为它自己造成的破损负责（`GameManifestProjectEditor.acceptDiagnosis`）**

> 装载完成那一刻就已经成立的整体诊断，**永不阻断**这次编辑（随 `warnings` 原文送达）；
> 只有**本次编辑新引入**的诊断才 fail-fast（零文件落盘）。
>
> 推论，也就是本轮的验收线：**无论工程处于什么状态，`target='project'` 都可用**
> （唯一例外见下方「承认的边界」）。

**病灶**：整体校验（`new GameManifestResolver(sourceSet(...)).validate()`）是一条**后置条件**，
而后置条件对「它在编辑之前就已经为假」这件事无能为力——它只会把「工程某处坏了」放大成
「所有编辑都做不了」。恢复逻辑被放在这个致命点的**下游**，所以装载期做多少降级都救不回来。
第十轮实测（终端 in-process 驱动真实 `GameManifestProjectEditor`，每种状态都扫六个 target）：

| 一次 `project:edit` 就能造出的状态    | 第九轮                                             | 第十轮                                                                                                                                       |
| ------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 两节点继承环 / 场景自环 / prefab 环   | 6/6 target 抛「继承成环」，**无 hint 无文件路径**  | 全通过，环随 warning 报出并点名 `set_extends`                                                                                                |
| 继承深度超过 4                        | 6/6 抛                                             | 全通过                                                                                                                                       |
| 两条路径同一个 scene / prefab id      | 6/6 抛「scene id 重复：a」，**点不出是哪两份文件** | 无关 target 全通过、诊断点名两份载体路径；**触碰那个 id 本身失败**并列出两条路径（第十一轮修实：第十轮这一格退化成了按数组顺序静默挑一份写） |
| `scenes:[p, p]`（同一路径声明两遍）   | 6/6 抛同上                                         | 解析期去重并留痕                                                                                                                             |
| 已声明的场景 / 资产清单是坏 JSON      | 6/6 抛                                             | 全通过；那份文件被排除在本次编辑之外，**一个字节都不动**                                                                                     |
| 一条路径同时是场景与资产清单          | 6/6 抛                                             | 全通过；冲突路径本次不写盘（`skipped write` 行，第十一轮补上「本次对它的改动没有落盘」这半句）                                               |
| 一份场景被同时声明成 prefab           | 6/6 抛（`activateDeclaredPrefabs` 里重解）         | 全通过。**同形的中立文件（两套解析器都读得懂）第十轮仍 6/6 抛**——装载与收尾两套拓扑，第十一轮 P1 修                                          |
| entryScene / extends / asset 引用悬空 | 6/6 抛                                             | 全通过                                                                                                                                       |
| 以上全部同时发生                      | 6/6 抛                                             | 全通过，语义操作全额修复，内容零丢失（第十一轮把「工程清单自指」也并进这一格，十步旅程实跑）                                                 |

**为什么这一版不会再出第三个 brick**（第十一轮重写）——先说清**上一版差在哪**，再给新论证。

上一版是**逐点枚举**：`target='project'` 这条路上「只有四个点能抛」，一个个说明它们不抛
（装载 `parseOrReport` 降级 / 声明激活按 I1 同形判据 / `resolveTarget` 第一行返回 /
`acceptDiagnosis` 在 `diagnosisAtLoad !== null` 时结构上没有 throw）。四条陈述**逐条都是真的**，
论证却仍然错了，因为第四条藏着一个没被说出来的前提：**`diagnosisAtLoad` 忠实快照了编辑前的拓扑**。
第十一轮 P1 就是这条前提的直接反例——装载期 scenes 与 prefabs 两个循环共用一个**跨种类**去重集，
同一条路径被 scenes 抢先认领后 prefabs 循环直接 `continue`，第二个角色对 `diagnosisAtLoad` 隐身；
而 `activateDeclaredPrefabs` 没有同一条去重，角色冲突在收尾**凭空出现**，`acceptDiagnosis` 于是
判成「本次编辑引入」并抛。实测 `scenes:[…,'shared/thing.json']` + `prefabs:[…,'shared/thing.json']`：
6/6 个 target 全死。**它不是又一个 brick，它说明 I4 的归因基准可能是错的**——
而逐点枚举那种论证形状，天生看不见「基准本身错了」这一类反例。

新论证换成**对状态的归纳不变量**，不再逐点枚举代码路径：

> **不变量 L（装载后成立）**：`game.project.json` 声明的每一条路径，要么已经物化在拓扑里
> （`workspace.scenes` / `prefabs` / `assets`），要么记在 `unreadable` 里；反过来，拓扑里的每一份
> 子清单都来自一条现存声明。装载期的三种就地修复各自维持它：`redeclare` 把声明改指到载体、
> `drop` 把声明和路径一起去掉、`excludeUnreadableDeclaration` 把路径记进 `unreadable`。

L 直接给出结论：**`activateDeclared*` 对「本次编辑没有改动声明」的批次是恒等映射**——它逐条遍历
声明，每一条要么在 `activeByPath` 里被原样复用，要么在 `unreadable` 里被跳过，`store.read` /
`bootstrapDocument` 那两个分支**结构上进不去**。于是收尾时的拓扑与装载时逐字节相同，
`diagnoseWorkspace` 是同一份输入的纯函数，`acceptDiagnosis` 拿到的诊断必然等于 `diagnosisAtLoad`，
两者要么同时为空、要么同时非空——**两种情况下 `acceptDiagnosis` 都不抛**。
声明真的被改了（`set_project`）时，新出现的诊断就是这批操作的产物，抛它正是 I4 要的。

L 是**可维护的**，因为它只有一条会被破坏的方式：装载期新增一个「跳过一条声明」的分支而不记账。
上一版正是这么坏的，而那个 `continue` 之所以能跨种类泄漏，是因为去重集是**两个孪生循环共享的
函数级变量**。现在两个循环合并成 `loadDeclaredManifestsOfKind(workspace, kind)`，去重集是它的
局部变量：跨种类泄漏不再是「别忘了」，而是**作用域上不可能**。同一份实现也让「装载与收尾用同一
份拓扑规则」从口头约定变成结构事实（原则乙）。

`assertNoSilentUndeclare`（I1）不在这条链里，因为它天生就是差分的：它比较的是
「装载时声明过的集合」与「现在声明的集合」，空批次下两者相等，永远不触发。

**这条论证证不了什么，也说清楚**：它保证的是「既存破损不会打死 `target='project'`」，
**不**保证「任何 target 都不抛」。触碰坏在那一点上的那个 target 仍然当场抛（见下方「承认的边界」）
——那是原则甲要的诚实，不是 brick。

**承认的边界（两档，第十一轮把第二档写实）**：

1. **`game.project.json` 自己读不出来**（坏 JSON / 空文件 / schema 不合格）时仍然致命，正文点名
   文件、逐条列出问题，并说明这是唯一无法降级的一份。理由不是懒得做，而是：拓扑的唯一来源坏了
   就没有「工程」可以 target，而拿自举基线顶上等于**抹掉用户的配置**。它也**不是「产品造得出、
   自己修不了」**——编辑器写盘前一定先解析过自己要写的文本，所以它造不出一份读不回来的工程清单；
   能造出这个状态的只有 `project:edit`，而 `project:edit` 也能改回去。
2. **触碰坏在那一点上的那个 target 本身，仍然当场抛**：一个 id 有两份载体（`resolveTarget`，
   点名全部载体路径）、资产清单这次读不出来（`requireReadableAssets`）、场景 / prefab 这次读不出来
   （采纳时重解，抛同一条解析错）。这三档**不是 brick**：它们有名有姓、给出出路，而
   `target='project'` 与其余每一个 target 照常可用——那才是修好它们的通道。
   I4 禁止的是既存破损打死**无关**的编辑；**该降级的是「打死无关 target」，不是「说实话」**。
   第十轮把 `indexUnique` 的装载期抛错降级成 warning 时，`resolveTarget` 用 `find` 取了第一条，
   于是这一格从「抛错」退化成了「按数组顺序静默挑一份写」（第十一轮 P2，见失败语义表）。

**写盘侧的两条硬保护**（与 I4 正交，判据是「写下去一定丢内容」而不是「工程自不自洽」）：
拓扑里的值是**占位**的路径永不写盘（当前只有一档：资产清单读不出来时顶上的空清单）；
一条路径被两个角色声明时那条路径**一个字节都不动**——`serializeWorkspace` 按路径收敛，
写下去只会剩最后一个角色的 canonical 形态。第十一轮改了这两条的**落地方式**，判据没动：

- **保护触发时必须让模型知道这次没写成**（原则甲）。上一版的占位那一档静默返回不可写，模型读到
  的是一次「成功但什么也没发生」。现在只要有改动被它挡下来，就出一条 `skipped write:` 摘要行 +
  一条写清恢复动作的 warning。
- **保护不许罩住拓扑的唯一来源**。上一版按**路径**记账「这次读不出来」，于是工程清单被误声明成
  场景时，它自己的路径进了那张表，拿着权威工程值的写入被自己挡掉（P0：`ok:true`、
  `diffSummary` 说 `updated project`、`changedFiles` 空、磁盘零变化，三种变体全同，且三条闭集出路
  全被 I1 封死）。判据收窄成「**我手里这份值是不是占位的**」——只有占位值写下去才会盖掉真内容；
  同时让「工程清单是自己的子清单」这个状态**结构上不存在**（下一节）。
- **角色冲突读的是声明，不是装载结果**：一条路径被声明成两个角色、其中一个这次解析不出来时，
  上一版会缩水成一个角色，那份文件被按另一个角色 canonical 重写。角色是 `game.project.json`
  声明出来的事实，与我们这次读不读得懂它无关。

**`game.project.json` 不能是自己拓扑的一员**（第十一轮 P0 的修法）。它是拓扑的根：一旦被
`project.scenes` / `prefabs` / `assets` 指到自己，它就会拿到第二个角色、或因为「按场景解析不出来」
被当成读不出来的文档，而这两条都会让写盘保护挡住**唯一能修拓扑的那个动作**。修法不是给保护开
例外（例外会随下一种形态再漏一格），而是让这个状态不存在：
**装载期就地摘除**（`dropped self-declaration` 摘要行 + warning 点名是哪一项），
**本次编辑新写进来的当场抛**（归因与 `throwIfDeclaredByThisEdit` 同形）。摘除不丢任何东西——
文件在磁盘上、工程清单这个角色照常读着它，少的只是一条结构上不可能成立的声明。

**`set_extends`：闭集必须写得了它自己读得懂的每一处拓扑**。闭集原来的九个动作能写实体、组件、
资产、工程拓扑，唯独 `scene.extends` / `prefab.extends` 一个都写不了——而清单**读**它、
解析器**按它**建继承链、`rename_entity` 还**沿着它**改引用。净效果是产品自己造得出、自己修不了：
一次 `project:edit` 写出的继承环，用语义 API 解不开。第六轮否决 `create_scene` 的理由在这里不成立
（那条是「`set_` 本来就读作 upsert，不该逼模型记仪式」，而这里根本没有任何动作可用）。
一个动作覆盖两个命名空间（与 `set_component` 的 scene / prefab 二相同形），裸 slug 按 target
补前缀。它**不查环、不查目标存不存在**——那两件事归 I4 统一归因，在这里再补前置谓词就又回到
五~八轮那条老路。

**第九轮四条欠账的结清**：

- `assertBootstrapIdIsFree` 的代码注释仍写着「下一次触碰该 id 会被当面报出」→ 已改实
  （编辑已声明的清单不扫盘，因此发现不了；被声明进工程时由 `assertOneCarrierPerId` 报）。
- `dropDanglingDeclaration` 漏「推不出 slug」那一支的 `entryScene` 撤销 → **那一支是空集**：
  走到那里的前提是文件不在磁盘上，因此它没有声明任何 id，而 `entryScene` 只能是
  `scene:<合法 slug>`。另半条（warning 送不到模型手里）由 I4 结构性解决：装载期修复后残留的
  诊断不再抛，编辑照常成功，警告随结果送达。
- `validateDocumentTopology` 的三条老门（`project.scenes/assets/prefabs` 新增了尚不存在的清单）
  → **已删**。全面自举之后结构上不可达，而它们留下的药方与现在的 upsert 行为完全相反。
- `canonicalAtLoad` 按路径记账被后装载的角色覆盖 → 改成**先到先得**
  （`rememberCanonicalBaseline`）：基线是「这份**文件**装载时长什么样」，与谁声明了它无关。

**报告与磁盘逐字对应，是怎么变成结构事实的**（第十一轮，原则甲的承载件）。不是「我检查过了」，
而是让摘要与写盘共用一个数据结构，最后由**变更清单**对账：

- 每一行摘要都带着**它说的是哪几份文件**（`GameEditSummary.paths`）。新增写行的站点必须给出归属，
  确实与文件无关的行传空数组。
- 自举的「`created …`」行标 `onlyIfWritten`：那份文件没进变更清单就**把这一行撤掉**。实测形态：
  `set_project({scenes:[], entryScene:null})` 会先给一条声明缺文件的场景补出基线、再把它摘出声明，
  上一版于是留下一句 `created scene: …`，而磁盘上从来没有过这份文件。
- 变更清单里**没被任何一行认领**的路径，自动补一行 `wrote: …`。实测形态：中途采纳的资产清单被
  canonical 重写，`changedFiles` 里凭空多出一份模型没听说改过的文件（P3；现在采纳站点自己出
  `declared assets manifest: …` / `declared scene: …` 行，兜底那条只在真的没人认领时才出现）。
- 写盘保护挡下一条**本来会变**的路径时出 `skipped write: …` 行 + warning。

由此得到三条**可从外部机械判定**的承诺，`packages/game/test/editor-and-tools.test.ts` 里对整张
坏工程表逐格锁着（「原则甲: 报告与磁盘逐字对应」那一组）：
① `changedFiles` 就是这次真正被改动过的文件集合，多一条少一条都算撒谎；
② 声称 `created …` 的路径一定在 `changedFiles` 里；③ 声称 `skipped write …` 的路径一定不在。
抛错那一档的承诺是「零文件落盘」，同一组锁一起断。

**口径**：`changedFiles` 是**磁盘的权威陈述**；`diffSummary` 的语义行说的是「这条操作应用了」。
一次把值改成它已有值的编辑，会有语义行而 `changedFiles` 为空——那不是撒谎，是幂等。
被禁的是「保护把写挡了却不说」「创建了却没创建」「写了却没人提」这三种。

**仍然登记、本轮不做**：

- `set_project({entryScene: null})` 单发时是静默 no-op（merge patch 的 `null` 是删键，解析器随后从
  `scenes[0]` 推回来）。改它要动 schema 三态，属新机制。它不构成死路，而且第十一轮起**报错正文
  会把这条语义说清楚**（「scenes 为空时那就是没有入口场景，非空时会回落到 scenes[0]」），
  所以它作为药方是可执行的。
- **`entity.parent` 没有就地写路径**：闭集能写 `entity.id` / `from` / `components`，而
  `parent` 是解析器**读**的字段（`assertAcyclicParents` / `camera.target` 校验都沿着它）。
  一次 `project:edit` 写出的 parent 自环，闭集只能靠 `remove_entity` + `set_entity` 整条重建实体来解。
  这与第十轮补 `set_extends` 的判据同形（「闭集必须写得了它自己读得懂的每一处拓扑」），
  但它**不构成 brick**：重建是一条真出路（本轮组合地狱旅程实跑过），也不影响任何别的 target。
  登记为裁量点，真机窗口后再定要不要给 `set_entity` 开 `parent` 这一格。

**I1 · 禁静默摘除（`GameManifestProjectEditor.assertNoSilentUndeclare`）**

> 装载时 `game.project.json` 声明过的每一条路径，编辑后要么仍被声明，要么那份文件在磁盘上
> 是空壳（canonical 形态 == 自举基线）。

`set_project` 用 merge patch、**数组整体替换**，所以重发整份数组是正常操作方式；一次打错同时
发生两件事：一条声明消失（有内容的文档被孤立）＋ 一条新声明出现（自举一份空的诱饵）。
前三轮的守卫全加在「创建」那一半，于是三格全漏：

| 实测复现                                                                       | 第七轮                                                            | 第八轮                                                |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ----------------------------------------------------- |
| `scenes:[…,'scenes/levl1.scene.json']`（basename 打错一字母，派生出另一个 id） | `ok:true`，3 个实体的场景被摘出声明，落一份空 `levl1`，零 warning | **失败**，点名 `scenes/level1.scene.json`，零文件落盘 |
| `assets:'data/assets.json'`（目录写错一格）                                    | `ok:true`，2 条资产整体消失                                       | **失败**，点名 `assets/assets.json`                   |
| `set_project({prefabs:[…]})` 漏一条（`activateDeclaredPrefabs` 孪生站点）      | 同上                                                              | **失败**，点名那份 prefab                             |

判据落在**转移**上，所以三格是同一条规则：它们都只是「`game.project.json` 里的一条路径」，
与 id 能不能派生无关——**资产清单根本没有稳定 id，创建侧的守卫结构上够不着它**，这就是
「谓词换转移」的直接证据。**有内容硬失败**（丢的是唯一副本，没有任何意图想在打错的同时丢内容）；
**空壳放行**并在 `diffSummary` 出 `undeclared …` 行 + 一条 warning——那一档什么都没丢，拦下来
只是仪式，但零 error 零 warning 地发生同样不许。

**I2 · 目标惰性物化（`resolveTarget` + `GameEditTargetIntentByAction`）**

> 目标清单在**第一条真要写进它的操作到达时**才被创建；`remove_*` / `rename_*` 到达时目标
> 还不存在就失败。行为由**操作顺序本身**决定。

第七轮把创建做成「批次里出现 `remove_*`/`rename_*` 即不创建」，论据是「这四个动作在一份刚建出
的空清单上没有一条可能成立」。**该论据已被实测证伪**：

```
target='scene:main'（不存在）
operations=[{set_entity hero …}, {rename_entity hero → player}]
第七轮：INVALID_REFERENCE，零文件落盘（错误正文还向模型断言了那条假前提）
对照组（同一批打在一份已存在的空场景上）：ok:true，两条操作都成立
第八轮：ok:true —— set_entity 先到就把场景建出来，rename 随后自然找得到那条实体
```

判据只看「批次里出现过什么」，却忽略批内在先的 `set_*` 已经把清单填满了。惰性化之后
**不需要任何前提论证**——没有可以被证伪的前提，也就不会因为想漏一种顺序而误判。

意图表是 `Record<action, 'assert' | 'upsert'>`（不是 `Set`）：闭集加一个动作，编译器当场要求
它表态，不会静默落进默认分支。

第七轮真正想保住的那句话仍然保住了，只是换了实现：打错 target 又以 `remove_*` 开头时，模型
拿到的仍是「找不到编辑目标 scene:levl-1。可用 scene：…」；而**混合批次**（`set_*` 先到、
target 确实被建了出来）里后续操作落空时，报错正文附上一句
**「scene:levl-1 是本次调用刚创建的（工程里原本没有这份清单）」**——那是我们手里本来就有的事实，
说出来即可，不必靠预测整批去把创建拦掉。

**I3 · 一个稳定 id 只许有一个载体（`assertBootstrapIdIsFree` / `findManifestCarryingId` /
`carriersOfId`；边界两格 `loadDeclaredManifest` 与 `assertOneRolePerPath`）**

> 编辑器创建一份新清单，当且仅当工程内没有任何文件已经携带这个 `(kind, id)`；已经有了就
> **采纳它**（登记进 `project`），不另起一份。

第七轮的门只查**已声明并装载**的场景，而文档明确保留「模型用 `project:edit` 直接写 `.scene.json`」
这条路（本文 §2.1「不要做的事」）。真机：手写 `levels/main.scene.json`（id=main、两个实体）→
`game:scene_edit(target='scene:main')` → `ok:true`，落一份新的空 `scenes/main.scene.json`，
手写那份连同实体被跳过，全程无提示，磁盘上从此两份 id=main。

修法不是「收窄手写支持面」也不是「报错」，而是**把扫描面对齐到模型能写的地方**：
新增 `GameManifestDocumentStore.listManifests()`——工程内所有 `*.scene.json` / `*.prefab.json`
的有界扫描（跳过 `node_modules`/构建产物/点开头目录，不跟随符号链接，条目越界当场失败
**绝不静默少扫**）。于是那条真机路径直接**走通**：采纳手写文件、登记进 `project.scenes`、
补上 `entryScene`、把新实体加进去，`diffSummary` 出一行 `declared scene: scene:main → levels/main.scene.json`。

代价与它的边界：扫描**只在要采纳或要创建时**发生，并在单次 `edit` 内记忆；编辑一份已声明的
清单**一次盘都不走**（有单测锁）。第七轮那次全目录 `list('prefabs')` 是**每次编辑**都走的，
所以这一版在常见路径上反而更省。

**文档口径修实（原「双射」措辞作废）**：真正成立的只有 I3 这一条「(kind,id) → 至多一个载体」，
而**不是**「id ↔ canonical 路径」——`project.scenes` 接受任意工程内相对路径，
`levels/main.scene.json` 声明 `id: main` 是完全合法的状态。`scenes/<id>.scene.json` 只是
**新建时的默认落点**，不是一条被强制的路径映射。

**强制时机的准确口径（第九轮修实：原「下一次触碰该 id 会被当面报出」是一句空头承诺）**：
I3 在**编辑器要采纳或要创建一份清单的那一刻**强制——那一刻，且只有那一刻，会扫工程目录。
编辑一份**已经被声明**的清单短路在 `loadedManifestEntry`，一次盘都不走（`manifestScans === 0`
有单测锁），所以 `project:edit` 事后手写出的第二份**在那条路径上发现不了**：实测
`project.scenes` 已声明 `scenes/main.scene.json` 而 `levels/main.scene.json` 也自称 `id: main`
时，`game:scene_edit(target='scene:main', [set_entity x])` 回 `ok:true`、`manifestScans=0`、
零 warning，手写那份连同内容被静默忽略。

上一版三处文字（本节、工具 `notes`、失败语义表）都写着它会被当面报出。**裁决是改文字不改代码**：
要让那句话成真，只能把「每次编辑都扫一遍工程」的代价加回来，而第八轮刚刚把它从常见路径上压掉、
并立了性能锁。代价的另一半也说清楚——那份没被声明的文件**不会被工程加载**，所以它只是一份
无人读的死文件，不是一份会悄悄生效的影子清单。它会在下一次**需要采纳或创建**该 id 时被报出
（例如声明被摘掉后重新触碰、或换一个落点），那时才是 I3 真正的执行点。

**装载边界（第九轮）：I3 的采纳那一半过去够不着装载站点**。`resolveTarget` 早就是「先找载体、
找到就采纳」，而「声明了却缺文件」的装载站点直接走 `bootstrapDocument`，同一条不变量在两个入口
给出相反结果。实测链条：手写 `levels/main.scene.json` → 被采纳并登记 → 模型照 `usage` 又手写一份
`scenes/main.scene.json` → 清理时删掉被声明的 `levels/main.scene.json`。此后装载只会「创建第二个
载体 → 撞 I3 → 抛错」，而装载是每一次编辑的**公共前置**，于是 `target='scene:main'`、
`target='assets'` 空批次、乃至**报错正文自己开出的那条 `set_project` 药方**全部抛同一句，会话
彻底不可用。判据是 code-standard §2.8 的分档：**装载路径上的失败要降级并记账，运行路径上的
不变量破损才 fail-fast**。所以：

- 载体在别处（唯一一份）→ **声明就地跟到载体**（`redeclared scene: … → …` 行，并落盘；
  基线取在修复之前，否则摘要说做了而磁盘上没做）。
- 接不上的两档（同 id 两份载体 / 文件名推不出 slug）→ **摘掉那条悬空声明**并在 `warnings` 里
  写清怎么接回来；`entryScene` 指着它时一并撤下（留一个指向已摘场景的入口等于把刚修好的工程
  重新判死，而 `set_project({entryScene: null})` **修不了它**——merge patch 的 `null` 是删键，
  解析器随后又从 `scenes[0]` 把它推回来）。摘除只发生在「声明指向的文件本就不存在」这一档，
  不动任何有内容的文件，与 I1 空壳那一格同判据。
- 真的去触碰那个 id 时（`resolveTarget`）**一条都没放宽**：仍然报「有 N 份载体」，不挑一份继续跑。

**路径侧投影（不是第四条不变量）**：I3 说「一个 (kind,id) 至多一个载体」，同一句话在路径轴上是
「**一个载体至多一个角色**」——一条路径不能同时是 prefab 和资产清单。缺这一格时提交清单会对同一
路径产出两条 change（`edit` 按 `[project, ...scenes, ...prefabs, assets]` 平铺算变更，而文本来自
按路径收敛的 `serializeWorkspace`，两处键法不同），真实宿主把「同批重复路径」当硬错整批拒。
收口方式是让判读与提交读**同一张带角色的表**（`topologyDocuments`），冲突在
`assertOneRolePerPath` 当场点名两个角色并给出没被占用的默认落点。

**为什么这一版不会再生第七条**：三条残留家族——(a) 创建侧守全了、移除侧没人守；(b) 用「对整批的
预测」代替「实际发生的顺序」；(c) 把一条没被强制的假设当前提——分别由 I1 / I2 / I3 关掉，
而且每条只有一个执行点：所有**声明变更**都必须经过 `game.project.json`（I1 在它归一化之后、
任何自举站点之前判读），所有**id 清单创建**都必须经过 `bootstrapDocument`（I3 在那里，
「谁携带这个 id」这个问题也收口成唯一的 `carriersOfId`），所有**目标解析**都必须经过
`resolveTarget`（I2 在那里）。加一个动作、加一种清单，都绕不开这三处。
第十轮补的 I4 同理只有一个执行点：所有**整体校验**都必须经过 `acceptDiagnosis`
（`diagnoseWorkspace` 是它唯一的求值器，`edit` 里已经没有第二处直接 `new GameManifestResolver(...)`
再 `validate()` 的地方）。

**闭集层级语义总表（第八轮定稿；文字与 `gameSceneEditTool` 的 `usage` / `notes` 必须逐字对应）**

「target 不存在」= 拓扑里没有、工程内也没有任何文件携带这个 id。
**工程内已有载体时一律先采纳**（登记进 `project` 并规范化格式），这一列只讲「一个载体都没有」。

| 动作                    | target 不存在时                         | 目标内的命名对象不存在时                                             |
| ----------------------- | --------------------------------------- | -------------------------------------------------------------------- |
| `set_entity`            | 创建 target                             | 创建实体                                                             |
| `set_component`(scene)  | 创建 target                             | **创建实体**（第七轮摊平）                                           |
| `set_component`(prefab) | 创建 target                             | 创建组件                                                             |
| `set_scene_meta`        | 创建 target                             | —（meta 缺席即空对象）                                               |
| `set_extends`           | 创建 target                             | —（值是 `scene:`/`prefab:` 引用或 `null`；裸 slug 按 target 补前缀） |
| `set_asset`             | `assets` 恒存在（缺席即自举）           | 创建资产                                                             |
| `set_project`           | `project` 恒存在（缺席即自举）          | —                                                                    |
| `remove_entity`         | **不创建 → 失败带「可用 scene：…」**    | 失败带「可用 entity id：…」；继承实体写 tombstone                    |
| `remove_component`      | **不创建 → 失败带可用清单**             | scene 上实体不存在则失败；**组件本身缺席是幂等 no-op**（两级同此）   |
| `remove_asset`          | `assets` 恒存在                         | 失败带「可用 asset id：…」                                           |
| `rename_entity`         | **不创建 → 失败带「可用 scene：…」**    | 失败带「可用 entity id：…」                                          |
| `operations: []`        | 创建 target（「确保它存在」的探路手势） | —                                                                    |

一致性判据：**采纳无条件；创建由「到达的那条操作」的意图决定——`set_*` 建、`remove_*` / `rename_*`
不建；判定发生在操作到达那一刻，不是对整批的预判。** 因此
`[set_entity hero, rename_entity hero→player]` 打在一份不存在的场景上是**成功**的（`set_*` 先到），
而 `[remove_entity player]` 打在同一个 target 上是失败的。

> **`operations: []` 的准确语义**（第八轮修实上一版的「不会重写已有内容」，第九轮再修实第八轮
> 自己写的「只重排键序与缩进」——同样是假的）：它是「确保这份清单存在**并被工程登记**」。
> 磁盘上已有草稿时会把它登记进 `game.project.json` 并规范化成 canonical 格式，
> `changedFiles` 因此常常是两条（`game.project.json` + 那份草稿）。规范化到底做了什么，
> 逐条实测如下：
>
> - **不丢**：已有键与值一条不少，未知字段（`extraTopLevel` / 实体上的 `mystery`）原样保留并各出
>   一条 warning，`notes` 保留，**实体顺序不变**（铁律⑦）。
> - **重排**：顶层与实体内的键序按 canonical 次序重写，缩进统一两空格。
> - **补齐**：schema 缺省字段被**显式写进文件**——scene/prefab 补 `kind` 与 `extends: null`，
>   每个实体补 `components: {}`。实测 `drafts/boss.prefab.json` 原本没有 `extends` 键，落盘后
>   多出一行 `"extends": null`。
>
> 这一格必须写到「补齐」这一层：空批次正是模型用来「只确认目标存在」的探路手势，一句
> 「只重排键序与缩进」会让它把随后 diff 里凭空多出来的几行读成别人改过文件。
> 补齐本身不打算改掉——`isEmptySceneManifest` 判「空壳」用的正是**与自举基线逐字节相等**
> （I1 那条判据的单源），少写一个缺省字段就等于把那个判据也一起改了。

> 表内**唯一一处不齐**：`remove_component` 删一个本来就不存在的组件是幂等成功，而
> `remove_entity` / `remove_asset` 删不存在的对象是失败。这不是本轮引入的，也不打算硬拉齐——
> 「指向已经是目标状态的操作是确认收尾不是错误」是 hardening 的既有铁律，而实体 / 资产那两格
> 的报错正文带可用清单，对拼写错更有用。**登记为待裁量点**，真要统一时两个方向都要连文字一起改。

- 写盘走规范化输出(canonical formatter),且**不得重排实体顺序 / 不得删 `notes`**(铁律⑦)。
- `operations` 数组形状抄工作区先例 `editOperationsSchema`
  (`../VelarOS-Platform/packages/project/src/tool-schemas.ts:779`)；但游戏编辑的同一批操作
  必须共享一个 `target`，所以 target 在顶层，operation 里不重复路径。

**失败语义**

| 情形                                                                                                                                         | 判定                                         | 回带什么                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `operations: []`                                                                                                                             | **成功**(铁律②)                              | `operationsApplied: 0`；确保 target 存在**并被工程登记**（草稿会被规范化：不丢内容、重排键序、补齐缺省字段）                                                                                                                                                                                 |
| target 缺席，且到达的是 `remove_*`/`rename_*`                                                                                                | 失败                                         | 「可用 scene / prefab：…」+「工程目录里也没有任何文件自称是它」+ 这条动作为什么不替你新建                                                                                                                                                                                                    |
| 本次编辑把一份**有内容**的清单摘出 `project` 声明（I1）                                                                                      | 失败                                         | 点名那份文件 + 为什么它会被孤立 + 三条出路(别重发该项 / 加回去 / 先删文件再改声明)。`entryScene` 正指着它时，第三条出路**必须连 `entryScene` 一起给**（第十一轮 P2：只说「先删文件再改声明」，模型照做之后会撞上一条悬空入口，而那句报错既不点名 `entryScene` 也不点名 `game.project.json`） |
| `entryScene` 指向一个不存在的场景                                                                                                            | 失败                                         | 点名 `game.project.json` 与 `entryScene` 字段 + 可用 scene id + 两条出路（指到现存场景 / 传 `entryScene:null`，并说清 null 在 `scenes` 空与非空时各是什么意思）                                                                                                                              |
| 要自举的稳定 id 已经有载体（I3）                                                                                                             | 失败                                         | 点名那份既有文件 + 两条出路(改 target / 先移文件再改声明)                                                                                                                                                                                                                                    |
| **触碰**一个在工程里有两份载体的稳定 id（I3）                                                                                                | 失败                                         | 列出全部载体路径；编辑器不挑一份继续跑。两份都**已声明**时在装载后的拓扑里当场判出（第十一轮修实：上一版 `find` 取数组里靠前的那一份静默写进去）；只有一份声明、另一份是事后手写的死文件时，仍**只在需要采纳或创建时才发现得了**——编辑一份已声明的清单不扫盘                                 |
| `game.project.json` 出现在自己的 `scenes`/`prefabs`/`assets` 声明里                                                                          | 装载时就有 = **成功**；本次编辑写进来 = 失败 | 装载那一档就地摘除（`dropped self-declaration` 行 + warning 点名是哪一项）；本次写进来的当场抛并说明工程清单是拓扑的根。判据见 §2.1.1「承认的边界」                                                                                                                                          |
| 一条**本来会变**的路径被写盘保护挡下（占位值 / 角色冲突）                                                                                    | **成功**，但改动没落盘                       | `skipped write: <路径>（原因；本次对它的改动没有落盘）` 行 + warning 给恢复动作。**不许静默**——那是撒谎，比抛错坏                                                                                                                                                                            |
| 装载时发现某条声明指向的文件不在磁盘上、而该 id 的载体在别处                                                                                 | **成功**                                     | 声明就地跟到载体，`redeclared …` 行 + 落盘；装载期的失败不许打死无关 target                                                                                                                                                                                                                  |
| 装载时那条声明既接不上载体也造不出来（同 id 两份载体 / 文件名推不出 slug）                                                                   | **成功**                                     | 摘掉悬空声明（`dropped dangling …` 行 + warning 写清怎么接回来），`entryScene` 指着它时一并撤下                                                                                                                                                                                              |
| 一条路径在拓扑里同时扮演两个角色（I3 的路径侧投影）                                                                                          | 失败                                         | 点名那条路径与两个角色 + 三类清单没被占用的默认落点                                                                                                                                                                                                                                          |
| 未知 `asset:`/`prefab:`/`entity:` 引用                                                                                                       | 失败                                         | 有效项清单 + 1-based 句柄(`buildValidItemsHint`),让模型引用序号纠正                                                                                                                                                                                                                          |
| 目标文件不是合法 JSON                                                                                                                        | 失败                                         | 行号 + 最近可解析上下文;并建议"先 `project:read` 看一眼"                                                                                                                                                                                                                                     |
| 判别字段非法(`visual.kind` 等)                                                                                                               | 失败                                         | 合法取值清单                                                                                                                                                                                                                                                                                 |
| 继承成环                                                                                                                                     | 失败                                         | 完整链路                                                                                                                                                                                                                                                                                     |
| revision 冲突(文件被并发改)                                                                                                                  | 失败                                         | expected/actual revision，让模型重读再改                                                                                                                                                                                                                                                     |
| 越界数值 / 缺省字段 / **无歧义**写错名字或位置                                                                                               | **成功**                                     | 钳制/默认/归一 → `appliedAdjustments` 逐条点名（`sprite`→`visual`、顶层 `canvasWidth`→`runtime.canvas.width` …）；判据与不收的候选见清单文档 §4.1①                                                                                                                                           |
| **无歧义**写错**形状**（ECS 风 `components` 数组 / 按 id 分组的 `entities`·`assets`·`clips` 对象 / 不带内容的 null·空容器）                  | **成功**                                     | 归一 → `appliedAdjustments` 逐条点名；判据见清单文档 §4.2①                                                                                                                                                                                                                                   |
| 解析器**读不懂**的形状（带内容的标量或数组落在键值表位置、对象落在裸标量数组位置、ECS 条目不说自己是哪个组件、同名组件两条、清单根不是对象） | 失败                                         | **零文件落盘**（磁盘一个字节都没动）；正文说清「你写的是什么 / 这一格要的是什么 / 怎么改」。**绝不静默摊成 `{}`/`[]` 再写回磁盘**——那是第十三轮 P0，见清单文档 §4.2                                                                                                                          |
| 真正未知的键                                                                                                                                 | **成功**                                     | 原样保留 + `warnings` 说「不会生效」并给可用键（v0 的每一层都属于这一档，含三种清单**信封**）。见清单文档 §4.1② 与 §4.2 的 P0-3 修正                                                                                                                                                         |
| 别名与 canonical 同时写下                                                                                                                    | **成功**（一份都不合并）                     | `warnings` 点名两边，让作者自己合并——替他挑一份是最坏的静默改写                                                                                                                                                                                                                              |
| 认不出来的颜色（`visual.color` / `meta.background`）                                                                                         | **成功**（运行期出诊断）                     | 收 hex 3/4/6/8 位、`0x` 前缀、`rgb()`/`rgba()`、任何浏览器认得的 CSS 颜色；认不出来时回落并往 `game:query_state({select:'errors'})` 写一条点名诊断——**不再静默换成紫色**。见清单文档 §4.2③                                                                                                   |
| `diffSummary` 超预算                                                                                                                         | **成功**                                     | 由 Kernel 通用 tool payload paging 换出并给可召回引用；game 域不复制 `sceneStateRef` 协议                                                                                                                                                                                                    |

**宿主文档端口的提交语义**：先验证整批 expected revision，再为每个文件写同目录临时文件并 rename；
中途失败对已替换文件做 best-effort rollback。它保证并发冲突在首个写入前失败、单文件替换原子，并在
V0 提供批次失败回滚；不虚构普通文件系统无法提供的跨多文件 crash-atomic transaction。

**不要做的事**:不要禁止模型用 `project:edit` 直接改 `.scene.json`。
硬前置门的死锁教训已存档(`docs/agent-execution-hardening.md` §4 最后一条:
编辑前置召回门已删除,**别再给编辑加前置激活门**)。正确做法是
①提示词强推荐 `game:scene_edit`;②解析器足够宽容,能吸收模型手写的文本改动。

### 2.2 `game:run` — 起 dev server(闭环的"跑")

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
  restarted: boolean,
  firstFrame?: { entityCount, renderedEntities, invisibleEntities } }  // 见下方「首帧可见性」
```

> **首帧可见性（第十二轮补，2026-08-01）**：页面就绪的下一刻读一次页面，把
> `renderedEntities` / `invisibleEntities` 与**页面攒下的诊断**拼进结果。
> `renderedEntities === 0 && entityCount > 0` = **跑起来了但画面上只有调试叠加层**——
> 这是最难自己发现的一档失败（真机第一手：`entities 3`、`errors 0`、FPS 正常、截图是真 PNG，
> 模型据此报告成功）。放在 `game:run` 而不只是 `game:query_state` 上，是因为真机上模型跑完
> 直接截图，**从没调过查询工具**。
>
> `runtimeErrors` 在内置服务那条路上过去恒为空（诊断攒在**页面**里而 `waitUntilReady` 只看得到
> 进程日志），这一批把两半接上。整段观测是 **best-effort**：读不到就照原样交回启动结果，
> 绝不让一次观测失败把「其实跑起来了」翻成失败——那是「监控把被监控者搞挂」的经典自伤。
> 判据与不误报的论证在 [game-scene-manifest-v0.md](./game-scene-manifest-v0.md) §4.1 ③。

**实现接缝(不新造进程管理)**:dev server 进程复用既有命令执行/后台任务肌肉
(`project:run` 一族 + backgroundJobManager)。命令来自 `game.project.json` 的 `dev.server.command`,
**必须过既有 `process:exec` 权限门与破坏性命令硬门化**——清单不是绕过审批的通道(安全铁律)。
V0 不暴露 `waitForReady=false`：一个“启动了但不能观察”的成功结果无法形成闭环。宿主等待
`readyText` 纯文本或 loopback URL；页面再等待固定窄桥 `window.__velarosGame`。V0 不接受项目提供
正则：就绪探测只做有界日志的纯文本包含与固定 URL 扫描，避免主进程执行灾难性回溯表达式。
回带给模型的 `startupLogTail` 会移除 ANSI 控制序列，并遮蔽 URL 查询凭据、URL userinfo 与常见
secret/token/password 环境赋值；原始后台日志仍由既有受限任务系统持有。
`game:scene_edit` 修改 `game.project.json` 后，composition 会立即刷新同一会话的运行时工程快照；
若旧实例仍在运行，下一次 `game:run` 强制重启并采用新命令、端口与入口场景，不允许复用旧配置。

> **缺省是宿主内置静态服务（2026-08-01 判决，本节其余文字按它读）**：`dev.server.command`
> **缺席不再回落成一条命令**，而是换一条运行路径——宿主在本进程内起一份绑 loopback、用临时
> 端口的静态服务，把「自带运行时的页面 + 已解析好的清单」送给 webview。工程只出清单，
> **不需要 `package.json`、不需要装依赖、不需要联网**；`game:run` 判定「可交互」的窄桥
> `window.__velarosGame` 由内置页面自己挂上，不再要求工程提供入口 HTML 与运行时依赖。
>
> 这补的是第六轮登记的那条缺口（三条事实仍然成立，只是不再拦路）：清单不是可运行工程 /
> 运行时那段代码跑在被服务的页面里而非宿主里 / `@velaros-ai/game` 发在 GH Packages
> （`access: restricted`）+ 依赖 `phaser`，模型自己补不出来。形态、安全边界、生命周期与
> eject 接缝写在 [game-engine-phase1-blueprint.md](./game-engine-phase1-blueprint.md) §8.3.1。
>
> **工程自己声明了 `dev.server.command` 的，走它自己那条路，本节下方全部失败语义原样适用。**
> 内置服务是缺省，不是唯一——「用户自带 web 工程」是长期支持的一等形态。
> 内置服务那条路没有子进程、没有启动日志、没有清单端口，因此不体检命令、不判端口一致、
> 也不会超时；它唯一的失败面是页面侧，走 `window.__velarosGameBootError` 当场回真原因
> （取工程失败 / 玩法脚本装不进来 / phaser 起不来），不退化成一次 15 秒静默等待。
> 已知边界：内置服务**不转译**，玩法脚本只直送 `.js` / `.mjs`；声明 `.ts` 的走 boot 负载里的
> `scriptIssues` 如实说清并给出两条出路。

**失败语义**

- **命令注定跑不起来 → 开跑前就失败（不烧 60 秒）**。命令形如 `<包管理器> run <脚本>` 而工程根
  没有 `package.json`、或脚本表里没有这个脚本时，宿主在 spawn 之前拒绝并点名缺什么、给出可执行
  的两条出路。只在这两档**确定**的情形拦；命令形态不认识、脚本表读不出来一律放行——体检不是
  权限门。
  > **第七/八轮修实（同族误杀八例）**：识别器只认**显式** `run`，剥掉一层配对引号，再拿
  > **正字母表** `^[\w:@.-]+$` 核对捕获物，最后排掉脚本文件形态（`.ts/.js/.mjs/…`）。
  > 历史误杀：`bun run server.ts`、`bun run ./scripts/dev.ts`、`bun run --watch dev`、
  > `pnpm dlx vite`、`npm exec vite`、`bun install && bun run dev`（以上第七轮修），
  > 以及 **`bun run dev&&echo x`**（第七轮换成 `\S+` 后捕到 `dev&&echo` 硬拒，旧版反而在 `&`
  > 处停住）与 **`bun run "dev"`**（捕到带引号的 `"dev"`，错误正文读作「scripts 里没有 ""dev""」）。
  > 判据取**正表**而不是黑名单，是这条函数前两版共同的病根：黑名单每漏一个字符就多一次误杀。
  > 裸形态（`yarn dev` / `pnpm dev`）现在刻意不体检：它与子命令长得一模一样，而它本来就有兜底
  > ——进程 50ms 就退，存活探针立刻判出真实错误，不会退化成 60 秒静默超时。
- **进程已经退出 → 立即失败**，不再等满 `timeoutMs`。宿主用 `kill(pid, 0)` 存活探针（不 exec）；
  pid 复用只会让判定偏保守（误判成「还活着」最多退回等满超时，绝不会把活着的说成死了）。
- **终态是判别联合，不许互相假扮**（`GameDevServerStartupOutcome` = `ready | exited | timeout`）。
  上一版没有这一格，宿主只能把超时伪装成一条 `source: 'compile'` 的记录塞进 `compileErrors`，
  模型读到的是「游戏编译失败：等待游戏 dev server 就绪超时（60000ms）」——错的类型、零可执行信息。
  `compileErrors` 现在只留给真的编译错误。
- **失败正文必须带启动日志末尾**（末 12 行 / 1200 字符）。唯一能让模型下一步做对的信息在进程
  自己的输出里（`error: Script not found "dev"`）；只把它放进 `diagnostics.startupLogTail` 等于
  从没送到模型手里——工具错误通道送达的就是 `Error.message` 那一句。
- 端口占用 → 失败并回带启动日志。V0 不擅自换端口，因为清单端口、进程输出与页面身份必须一致；
  要换端口由模型显式语义编辑工程清单后重跑。
- 编译失败 → **失败**,但回带首个错误的 `file:line` + 完整 `compileErrors`(这是自修复循环的燃料)。
- 超时 → 失败,回带 `startupLogTail`；controller 保证回收刚启动的进程。
  `timeoutMs` 默认仍是 60 秒（模型可在 1s–180s 之间显式给）：**问题从来不是时长，而是「对着一个
  已经死掉的进程等满时长」**，那一档现在提前判出。冷启一个真实 Vite 工程在 60 秒内是宽裕的。
- 已在跑 + 同 scene + `restart` 未置 → **成功幂等**返回现状。
- 已在跑 + 不同 scene → 切场景(优先热切;不支持热切则等价 restart 并回显 `restarted: true`)。

### 2.3 `game:stop` — 停 dev server

**意图**:干净停掉 dev server。

**输入**:`{ force?: boolean }`。**输出**:`{ status: 'stopped', wasRunning: boolean, exitCode?: number }`。

- **幂等**:未在跑 = 成功 `wasRunning: false`,不是错误。
- 终止细节归宿主 background process 句柄：普通 stop 用宿主生成的 `terminateCommand`，
  `force: true` 用 `forceTerminateCommand`（缺失时回落普通命令）。game 包不自行拼 PID 或信号命令。

### 2.4 `game:screenshot` — 抓舞台画面(闭环的"看")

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
- V1(webview 舞台):Desktop 侧窗口截图路径 `apps/desktop/src/main/desktop/IpcHelpers.ts`
  与 hook 截图 `apps/desktop/src/main/hooks/DesktopHookSessionHandlers.ts:161` 都是 `capturePage()`,
  game 舞台接同一条。

**失败语义**:未运行 → 失败并指路 `game:run`;首帧未渲染 → 失败并建议加 `waitFrames`;
图像超预算 → 按既有截图预算裁,**不算失败**。

> **实现判决**：V0 保留 `game:screenshot`。原因是 game 页不属于 browser 空间当前站点，直接让模型
> 调 browser screenshot 会控制错页面；稳定语义名仍然是薄转发，不产生第二套截图实现。

### 2.5 `game:query_state` — 读运行态(闭环的"看"的结构化一半)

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
{ select:'scene', scene:'level-1', running:true, url, entityCount:24,
  renderedEntities:24, invisibleEntities:0,   // 两者之和 = entityCount；见清单文档 §4.1③
  fps:58, elapsedMs:12_400 }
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

### 2.6 `game:input` — 注入输入(闭环的"验")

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

V0 不提供 `game:assert`，也不扩 `game:query_state` 的读取语义。原因：

1. 模型本来就能基于结构化结果判断；再做领域 assert 只会复制查询路径与失败语义。
2. agent-lab 从 debug 原始 tool-result 提取 before/after、error total、entity count 等地面真值，
   不依赖模型措辞，也不需要一个“为了测试而存在”的生产工具。
3. 更大的 tool result 由 Kernel 通用 payload paging 接管，不需要 game 私有结果/断言存储。

硬约束仍在：断言不成立不是工具失败；不允许任意代码表达式；未来若出现多个真实外部消费者都需要
同一结构化断言 DSL，再从 core 查询结果之上加纯函数，而不是在页面端另写一份取值。

## 4. turn-context 三源规格

三源属于 **V1 壳接线**，V0 尚未注册 FanIn/renderer source。V0 的错误闭环直接通过
`game:query_state {select:'errors'}` 完成；journey-game 不伪造 delta/chip。下面保留 V1 契约。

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
  inspect: { tool: 'game:query_state', argsHint: { select: 'errors' } }
  ```
- **合并与上界**:同 `signature`(message+file+line 归一化)合并计数,ring buffer 有界;
  溢出走 FanIn 既有的省略行机制(`droppedBeforeSeq`)。
- **anchors**:若当前有未清零错误,额外一条 anchor:
  `'游戏运行中有未处理报错 N 条(game:query_state select:errors 可查)'`。清零后 anchor 消失——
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
  inspect: { tool: 'game:query_state', argsHint: { select: 'entity', entityId: 'player' } }
  ```
- **同型先例**:浏览器的"点元素→chip"(`BrowserElementSelection`)与 Workbench 的行内评论 chips。
  注意两者都是**具名硬类型**,不存在泛化的"自定义 chip 种类"API——game 的选择要么复用一个通用形状,
  要么在 UI 包加具名契约(跨仓,过 UI 四道门)。
- **只上报,不改清单**:选中不等于修改;改参数走 `game:scene_edit`。

### 4.4 `game.scene-state`(anchors-only,照 `browser.current-page` 形状)

- **payload**(每轮重算,anchors 不进 chip):
  ```
  '当前游戏:level-1(实体 24;运行中 http://localhost:5173;FPS 58)。
   状态已是最新,无需先调用 game:query_state 确认。'
  ```
  未运行时:`'游戏未运行(game:run 启动;工程 starfall,入口 scene:main-menu)。'`
- 那句"无需先确认"是刻意的:`BrowserCurrentPageSource.ts:48` 与 `ProjectRootsSource.ts:52`
  都这么写,实证能省掉开局 1-2 个探测 roundtrip(288 会话审计:48% 会话开局在查纯静态信息)。
- 别塞易变字段进去做前缀缓存杀手:高频变化的量(FPS/帧数)只给粗粒度,细数据留给 `game:query_state`。

### 4.5 chips 文案思路

- 动词+对象+计数,≤ 12 字;**具体优于泛化**:「TypeError ×3」优于「发生错误」。
- selection chip 带实体 id(用户要能一眼认出自己点的是哪个)。
- scene-state 不做 chip(anchors 不是 chip,不可划掉)。
- 一条 delta 的 `summaryText` 是**冻结进消息的最终文本**,main 侧一次性格式化,冻结后不得重排版
  (`turnContext.ts:27` 的注释是硬要求)。

## 5. 与现有工具族的边界

_*原则:凡"页面级"能力一律经 BrowserRuntime 宿主端口,game:* 只做游戏语义的薄封装。_*
浏览器即引擎(定案②),但 game 页是项目会话拥有的隔离 page session，不是 browser 空间当前站点。
复用底层运行时，不复用错误的站点身份，也不让一个模型工具调用另一个模型工具。

| 能力                  | 现有实现(已核实)                                             | game:* 怎么做                                                                                              |
| --------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 截图                  | BrowserRuntime `captureScreenshot` / BrowserScreenshotEngine | `GameRuntimePageHost.screenshot` 薄转发，固定 artifact root 与 game session                                |
| console / 报错 / 网络 | BrowserRuntime 页面诊断 + game runtime 内部 diagnostics      | V0 query 固定页桥；V1 `game.runtime-errors` 源再消费同一份有界记录                                         |
| 页面求值              | BrowserRuntime `evaluateScript`                              | 只调固定 `window.__velarosGame.query/input`，不接受任意脚本                                                |
| 输入派发              | game runtime 的 logical action → 实际键位跨帧派发            | `game:input` 传结构化步骤；范围锁在游戏画布                                                                |
| 性能 trace            | `browser:performance`(`src/tools/Performance.tool.ts:24`)    | `game:query_state select:'perf'` 只给游戏语义指标(FPS/帧时/实体数),深挖 trace 让模型用 browser:performance |
| 命令执行 / 进程       | `project:run` + backgroundJobManager                         | `game:run`/`game:stop` 封装,过 `process:exec` 权限门                                                       |
| 文件读写              | `project:read`/`project:edit` 一族                           | `game:scene_edit` 只管清单语义;TS 代码照常用 `project:edit`(**不要**为游戏另造代码编辑工具)                |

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
- **常驻**:`game:run` / `game:query_state` / `game:scene_edit` 应进空间常驻集,
  否则每轮多一次 `tooling:map` 换入 = 纯空转(这是踩过的实证)。跨空间常驻名单在
  `apps/desktop/src/shared/capabilities/DesktopResidentTools.ts` 的 `ResidentControlToolNames`(第 7 行);
  空间基座类别由 `getDefaultToolCategoriesForSpace`
  (`apps/desktop/src/shared/capabilities/DesktopToolSpacePolicy.ts:264`)给出,常驻集在
  `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `getResidency`(第 127-147 行)组装。
  V0 已把这三个名字加入 `DesktopResidentTools`，其余 stop/screenshot/input 按需加载。
- **工具专属卡(V1)**:`ToolRenderRegistry.register(toolName, component)`
  (`../VelarOS-Platform/packages/ui/src/conversation/tool-render/ToolRenderRegistry.ts:53`),
  范本在同目录 `registrations/*.tool-render.tsx`。未注册自动回落默认卡,零架构判决。
  卡片用 `ActionCard` + `CardKit` 零件盒拼(禁裸色值/禁 className 逃生口,Platform 有棘轮检查)。

## 6. desktop-game-loop 旅程的判据思路

**形态铁律**(用户 2026-07-17 裁定):只收「同一会话持续推进一个任务」的连续旅程,
**不写散装单测/逐案例开会话的探针**。韧性/模式/派发等断言一律作为旅程中的一轮编排进去。

**接入**:旅程是 `dev/agent-lab/Catalog.ts` 里的版本化纯数据 `desktop-game-loop`,挂进 `DesktopSuites.game`。
**常设独立套件,不并入 `friction` 门**(2026-07-30 追裁,同 `docs/kernel-contract.md` §16.2 验收条):
改游戏链路必过 `bun run agent-lab run --suite game`;并入仅在 V1 落地且连续稳定(两周零假红)后重议,默认不并。
现成骨架照抄同目录的 `desktop-browser-research`。判据写在 `dev/agent-lab/Verifier.ts`,
夹具写在 `dev/agent-lab/Fixtures.ts`;send/settle/归档由 `@velaros-ai/agent-lab` 的 Driver 与 runner 承担。前置:app 正在运行。

**可机械断言的信号(六类,全部有地面真值)**

| 信号            | 怎么断                                                                                                                                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清单落盘        | `scenes/main.scene.json` 存在 + `JSON.parse` 通过 + `entities` 含 id `player`。**必须断精确路径**——禁止全盘 grep 后取第一项(会把别的项目/历史会话误当本轮真值)                                          |
| dev server 起停 | `game:run` 后 `url` 可 fetch 200;`game:stop` 后端口不再监听                                                                                                                                             |
| 截图产物        | 产物文件存在 + 大于阈值字节 + PNG 魔数校验                                                                                                                                                              |
| **报错清零**    | V0 故意引入一个报错 → 从 debug 原始 `game:query_state select:'errors'` 结果断计数 > 0 → 让 AI 自修 → 断言最终为 0；V1 再叠加 `game.runtime-errors` delta。**这是护城河闭环唯一的直接证据,最重要的一条** |
| 输入→状态变化   | `game:input` 注入 `jump` → `game:query_state` 里 `player.transform.y` 相对上次减小(真的跳起来了)                                                                                                        |
| 全局门          | 零工具调用失败:`diffDebugToolSnapshots` 的 `failures.length === 0`(照 `journey-browser.mjs` 的 `health()` 与结尾全量扫;门 = 0)                                                                          |

**已落轮次(8 轮,同一会话连续推进一个游戏)**

1. **G1 建内容工程**:电池先放稳定的最小 Vite/runtime host，AI 创建 project/scene/assets → 精确路径、
   JSON、`player`/`ground` 断言。预置的是引擎 host，不预置游戏内容。
2. **G2 语义加障碍**:必须用 `game:scene_edit` 加 `obstacle-1` → 工具名 + static body。
3. **G3 起跑 + 自证**:`game:run` + query + screenshot → URL 200、实体数、PNG 魔数/字节阈值。
4. **G4 输入验证**:query player before → `game:input jump` → query after，严格断 y 变小。
5. **G5 引入报错 → 同轮自修复到清零**(核心轮):从 debug 原始 tool-result 断
   errors totals 至少一次 >0 且最后为 0；V0 不假装已有 turn-context delta。
6. **G6 prefab 与实例补丁**:抽 prefab、放三个敌人只改出生点 → 严格断每个实例只有
   `from + transform`，旧 slug id 不重排。
7. **G7 观察后调参**:restart/query `obstacle-1` → 语义改色 → restart/query；V0 不伪造尚属
   V1 的 overlay selection hook/chip。
8. **G8 停服 + 会话内回引**:`game:stop` 后固定端口不可达，本轮禁止 `game:run`，回答 speed=230。

**断言容错纪律**:文本断言宽容(正则片段、关键字命中数),结构断言严格
(文件存在、JSON 可解析、计数、字节数)。地面真值不许依赖模型措辞。

## 7. 本文标注的裁量空间(实现者自行拍板)

1. **验收断言**：V0 已裁为“结构化 query + 调用方断言”，见 §3。只有出现多个真实产品消费者共同
   需要 DSL 时才重议，不因电池方便新增生产工具。
2. **V0 screenshot**：已保留薄转发，见 §2.4；不再是开放点。
3. **六件套是否还该合并**:`game:run`/`game:stop` 能合成一个 `game:runtime{action:'start'|'stop'|'restart'}`。
   定案是六件套;若实现者觉得两个名字比一个判别联合更好用,保持定案;反过来想合,
   请对齐 hardening §6"工具合并候选"待裁决列的口径。
4. **`game:input` 的逻辑动作 vs 键码**:v0 建议逻辑动作优先。若工程清单的 `input.actions` 落地更晚,
   先只支持键码也行。
5. **turn-context 三源的形态**:`game.runtime-errors` 定 deltas、`game.scene-state` 定 anchors-only、
   `game.selection` 定 deltas。若实测 selection 更像稳定态(用户选中会持续一段),可改 anchors。
6. **报错源的粒度**:编译错误与运行时错误合一条源 vs 拆两条。合一条省接线,拆两条 chip 更清晰。
7. **`game:query_state` 的 `select` 分支集**:五个分支(scene/entities/entity/errors/perf)是草案;
   增删按真实使用频次调。
8. **类别 scope 的 V0 落法**：已定 system/project default、browser deny，见 §5；V1 切 game scope。
9. **overlay 查询 API 的注入方式**：V0 已定固定 `window.__velarosGame` 窄桥；V1 可把 transport
   换成 preload/IPC，但 query/input 领域契约不变。
10. **`game:scene_edit` 的 op 集**:九个 op 是草案。追加类语义(`add_tag`)要不要进 op 层,
    见清单文档 §6 裁量点④。
