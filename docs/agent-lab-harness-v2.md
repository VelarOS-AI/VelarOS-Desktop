# Agent Lab 训练场 v2：从被动归档到主动实验台

> **2026-08-01 现状**：本文描述的 `tools/agent-lab/` 已整体删除，练习场重做为 Platform 独立包
> `@velaros-ai/agent-lab` + 本仓薄接入 `src/devtools/agent-lab/`。运行手册看 [agent-lab.md](./agent-lab.md)；
> 本文保留为当时的动机、踩坑与判决记录，路径与命令不再修实。
>
> **地位声明（写作当时）**：本文是 `tools/agent-lab/` 的形态判决——它当前是「跑完再归档、人去翻」的被动记录器，
> v2 要把它变成**主动实验台**：跑的过程里就掐断打转、跑完直接出一页可视化结论、多次运行之间能自动
> 对比与回归。服务三个真实需求：① 迭代找 bug（提难度提广度）；② codex/claude 与内部 agent 的
> 能力差对比（内部走 DeepSeek V4，能力差是已知前提，要量化而非猜）；③ 上下文治理的论文数据。
>
> 判据尺子仍是 [code-standard.md](./code-standard.md)；形态铁律（只写「同一会话持续推进一个任务」的
> 连续旅程电池，不写散装单测）不变，见 [CLAUDE.md](../CLAUDE.md)。
>
> **2026-08-01 接管注记**：§六 实施顺序的 **④ 对比矩阵 / ⑤ 压缩账图表**已由
> [agent-lab-package-blueprint.md](./agent-lab-package-blueprint.md) 接管（分别落在该文的 P2 / P3 期），
> 并在那里补齐了本文没定的前置（预算对齐、driver 能力核实、配对差与聚类口径）。本文 §一~§五的现状
> 盘点与动机仍是权威，①②③ 的落地记录（§七 / §八）不动。

## 一、现状盘点（2026-08-01 核对磁盘）

已有的东西比想象的多，v2 是**补接线**而不是重写：

| 件                         | 现状                                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run.mjs` / `suites.mjs`   | 套件与电池调度                                                                                                                                                                                                       |
| `client.mjs`               | 经 velar-hooks 驱动真机的客户端；`waitIdle` 是全部电池等待的唯一咽喉                                                                                                                                                 |
| `analyze.mjs`              | **纯函数**信号抽取（`toolsUsed` / `finalText` …）——「同一份磁盘产物→同一份结论」                                                                                                                                     |
| `detectors.mjs`（v2 新增） | 探测器内核：**19 个探测器**的纯函数本体 + 形状归一化 + 相位门 + 阈值                                                                                                                                                 |
| `inspect.mjs`              | 三个输入面（磁盘/内核/注册表）的读取与汇总；探测器判据已下沉到 `detectors.mjs`                                                                                                                                       |
| `watchdog.mjs`（v2 新增）  | 运行期采样与掐断动作、掐断账本                                                                                                                                                                                       |
| `manifest.mjs`（v2 新增）  | run manifest 与归档读写唯一口                                                                                                                                                                                        |
| `selfcheck.mjs`（v2 新增） | 等价性回放自检（离线，不需要 app）                                                                                                                                                                                   |
| `scoreboard.mjs`           | 追加 `scoreboard/history.jsonl`，逐轮记 `passedRounds/totalRounds`、`toolCalls`、`toolFailures`、`problemsByDetector`、`totalTokens`、`costUsd`、**`ctxPercent`**；v2 起加记 `harness`/`engine`/`space`/`exitReason` |
| `runs/<name>-<ts>/`        | `progress.json` + `report.json`                                                                                                                                                                                      |

**盘点勘误（实施时核对磁盘发现，两处与初稿不符，判决不变）**：

- 探测器实际是 **19 个**不同的 `detector` id，不是 20 个（口径已固定成 `detectors.mjs` 的
  `DetectorCatalog`，以后按目录条目数数；其中 `session-dir-missing` / `debug-unavailable` 是汇总
  入口产出的状态项，不是落盘指纹）。
- **`report.json` 早就不是纯数组**。纯数组只存在于 2026-07-12 那批已退役的 `browser-perf-*` 归档；
  现役 16 块电池写的是 `{ sessionId, passed, total, records, …}`。所以真缺口是**缺 run 级元数据**，
  不是「形状是数组」——`records → rounds` 的改名因此不是修 bug 而是统一口径，收益只在读侧单源。

**三处真缺口**（v2 要补的就是这三处，其余不动）：

1. ~~**探测器只在跑完后才看**~~ **（已补，2026-08-01）**。`toolmap-read-loop` 早就能识别「反复搜同一个
   工具无进展」，但它是事后分析——真机 e2e 里模型曾在一个可选能力空间连搜 8 次 `tooling:map` 绕了 59 秒，
   没有任何东西掐断它。**探测能力有，掐断权没有。**
2. ~~**`report.json` 没有 run 级元数据**~~ **（已补，2026-08-01）**：哪条电池、哪个引擎/模型、
   哪个空间、代码 SHA、配置快照。没有这层，横向对比与回归都无从下手。
3. ~~**没有渲染层**~~ **（已补，2026-08-01）**。结论此前只能靠人读 JSON 或看 stdout；
   现在 `report.mjs` 出一页自包含 HTML（落地记录见 §八）。

## 二、v2 三件事

### 1. 实时探测 + 自动掐断（最高价值，也是最小改动）

把 `inspect.mjs` 的探测器从「事后一次性扫归档」抽成**可增量喂的形态**：同一批纯函数，
既能吃完整归档（现有用法不变），也能吃「到目前为止的转录 + 运行态快照」。

跑的过程里每 N 秒喂一次（复用 `velar-hooks stream` 的事件与 `runtime` 快照），命中即按等级处置：

| 探测器等级                                                                        | 处置                                          |
| --------------------------------------------------------------------------------- | --------------------------------------------- |
| `fail` 类（`stuck-running-tool` / `placeholder-leak` / `tool-failure` …）         | 立即 `abort` 本轮，记 `abortedBy: <detector>` |
| **打转类**（`tool-retry-loop` / `toolmap-read-loop` / `turn-tool-density`）超阈值 | 立即 `abort`，这是本条的主要动机              |
| `warn` / `info`                                                                   | 只记账，不打断                                |

**为什么这条排第一**：一次打转浪费的是墙钟、额度和机器温度三样，而它恰恰是最容易机械识别的
失败形态（同一工具同参数重复、tooling:map 反复读同一页）。让实验台自己掐断，等于把
「人盯着」这条不可扩展的环节去掉——**没有它，提难度提广度只会等比例地放大浪费**。

留一个 `--no-abort` 开关：诊断「为什么会打转」时需要看完整打转过程。

### 2. Run manifest：可对比的最小元数据

`report.json` 改成 `{ manifest, rounds: [...] }`，manifest 至少含：

```
battery, suiteId, startedAt, finishedAt, exitReason
engine:    { kind: 'velar' | 'codex' | 'claude-code', model, reasoningOrThinking }
space:     'system' | 'project' | 'browser' | 'engine' | string
workspace: { rootPath, gitSha }            // 被测项目的代码身份
harness:   { desktopGitSha, platformGitSha } // 产品自身的代码身份——回归要靠它对齐
config:    治理臂 / runProfile / 权限档 的快照
```

**`harness` 那两个 SHA 是回归分析的锚**：没有它，「这次比上次差」分不清是产品退化还是任务变难。

### 3. 单页可视化 + 自动分析

`report.mjs`（新）把一次 run（或多次 run 的对比集）渲染成**自包含 HTML**：零外部请求、
内联样式与数据，直接双击能开、也能挂进 CI 产物。

页面骨架（按业界成熟形态取，不发明轮子）：

- **顶部结论条**：通过轮次、墙钟、工具调用/失败、探测器命中、峰值 `ctxPercent`、是否被掐断及原因
- **时间轴**：逐轮泳道（思考 / 工具调用 / 等待确认 / 压缩事件），横轴真实时间——
  打转在时间轴上是一眼可见的重复色块
- **上下文曲线**：`ctxPercent` 随轮次变化，压缩事件标注为竖线（含压缩前后 token）
- **工具直方图**：调用次数 / 失败率 / 单次耗时分布
- **探测器面板**：命中逐条列出 + 证据跳转
- **对比视图**：同任务多 run 并排（下节），差异高亮

自动分析不做「AI 写总结」这种不可复现的东西，而是**规则化判词**：由 `analyze.mjs` 那套纯函数
产出结论（「本轮被 `toolmap-read-loop` 掐断，根因候选：该空间工具未注册」），
保持「同一份产物→同一份结论」这条现有铁律。

## 三、对比矩阵（服务需求 ②）

新增 `run.mjs --matrix`：同一份任务清单 × 多个执行体 × 多个空间，产出可并排的 run 集。

```
执行体轴：velar(内部, DeepSeek V4) | codex | claude-code
空间轴：  system | project | browser | 自定义 Mod 空间
```

**归一化很关键**：不同执行体的 token 计费与工具面都不同，直接比 `totalTokens` 没意义。
比这些：

- **任务完成度**（电池断言通过率）——唯一的硬指标
- **到首个有效动作的墙钟**（模型多久开始真干活）
- **工具调用效率**：有效调用 / 总调用（打转与重试计入分母）
- **上下文效率**：完成同一任务的峰值 `ctxPercent` 与压缩次数
- **失败形态分布**：`problemsByDetector` 的分布差异比总数更有信息量

内部 agent 走 DeepSeek V4、与 codex 有已知能力差——所以**结论要落在「差在哪一类失败上」**，
而不是「谁分高」。差在工具选择上就去优化提示词与常驻集；差在长链路保持上就去优化上下文治理。

## 四、上下文治理数据（服务需求 ③，论文用）

现有 `ctxPercent` 与 `context-estimate-sanity` 是种子，但论文要的是**逐次压缩的可复原账**：

每次压缩落一条记录：触发条件（水位 / 频次 / 结构性信号）、压缩前后 token、
被丢弃与被保留的段落分类、随后若发生召回则记召回命中率。
这套账本身就是 [context-governance-v2-design.md](./context-governance-v2-design.md) 的驻留账本投影，
**不新建第二套数据源**——实验台只做「把它抽出来渲染成可分析的形态」。

可回答的问题（论文口径）：压缩收益随轮次的衰减曲线、压缩后任务完成度的变化、
不同治理臂在同一任务上的对比、召回是否真的补回了被丢的关键信息。

## 五、创新点（不多，但要真）

1. **主动掐断**：把事后探测器变成运行期熔断。业界常见的 agent 评测台多是「跑完打分」，
   打转成本照付；这里把最容易机械识别的失败形态直接止损。
2. **产品身份进 manifest**：`desktopGitSha` + `platformGitSha` 让「退化 vs 任务变难」可区分——
   这是把 agent 评测当**回归测试**而不是排行榜看的前提。
3. **失败形态分布作为对比主指标**：跨执行体比「差在哪一类失败」而非比总分，
   直接指向优化动作。

## 六、实施顺序

1. ✅ 探测器抽成可增量喂 + 实时掐断（`inspect.mjs` 拆纯函数 + `client.mjs` 接线）
2. ✅ `report.json` 加 manifest（含两个 SHA）
3. ✅ `report.mjs` 单页渲染 + 规则化判词（2026-08-01，见 §八）
4. `--matrix` 对比运行与并排视图
5. 压缩账投影与论文口径图表

前两步是后面全部的地基，且不依赖任何真机结论，可先做。

## 七、前两步的落地记录（2026-08-01）

现行用法与开关看 [Agent Lab 产品接线](./agent-lab.md)；这里只记旧 v2 的**判决级差异与欠账**。

**三条与初稿不同的实现判断**（实施者能动性，理由都在代码注释里）：

1. **掐断按「本次等待窗口内的增量」判，不按会话累积**。`get_debug` 的轮投影是整会话累积的，
   而电池是「同一会话连续 13 轮」的旅程——直接拿累积计数比阈值，一条每轮都合法调一次
   `project:list` 的旅程会在第 6 轮被自己掐死。每次 `waitIdle` 建一个新看门狗，首次采样只立基线。
   这是本批**最容易写错、也最容易在真机上灾难化**的一条。
2. **`tool-failure` 不夺取掐断权**（偏离 §二 表格的 fail 类清单）。韧性电池**故意**造工具失败与
   权限拒绝（chaos 的工具中中止、`rejectConfirmations` 的权限门轮），一见失败就掐等于把这些
   轮次做成不可跑。它仍是收尾体检的 fail 级门判据；要掐得显式 `--abort-on=tool-failure`。
3. **采样走轮询 `get_debug(full)`，不走 `velar-hooks stream`**。SSE 事件里没有工具参数
   （`payload` 不带 `input`），而同参重试判据非它不可；`waitIdle` 本来就在轮询运行态，
   顺带采样比再拉一条 SSE 少一套生命周期。

**接线点选择**：看门狗接在 `client.mjs::waitIdle`——16 块电池的 24 处等待全走它，一处接线全场
生效、电池零改动。manifest 反过来必须每块电池自己写（写盘点在电池里），所以统一收口成
`manifest.mjs::writeRunReport`，电池侧只换了 sink 调用、对象字面量原样不动。

**正确性证明 = 等价性回放，零发热**（`bun tools/agent-lab/selfcheck.mjs`，本批实测全绿）：
53 份历史内核归档 / 159 个时间切片逐片喂增量路径、43 个真实会话双形状喂、合成 fixture 逐条命中
19 个探测器与相位门与掐断阈值、注入假 command 跑通掐断链路；`--baseline` 还对 246 个会话目录
逐字比对了重构前的 `inspect.mjs`。**改探测器或阈值后必跑这条**。

**欠账**：

- 真机零验证：本批全程未启动 app、未跑任何电池。第一次 `friction` 跑完要确认三件事——
  看门狗没有误掐合法长轮、`manifest.engine/space/config` 真被探到（探测走 hook，非官方账号
  会 `FEATURE_GATED` 回落 null）、`get_debug(full)` 每 30s 一次的采样开销可接受。
- `engine.kind` 目前恒 `'velar'`（可用 `VELAR_LAB_ENGINE_KIND` 覆盖）：hook 投影里没有引擎身份，
  外部引擎的真实标注等 §三 `--matrix` 那步一起做。
- 历史 `scoreboard/history.jsonl` 的老行没有身份字段，与新行只能比数字趋势。

**不可增量判定的探测器**（相位门里声明为归档面独占，不是遗漏）：`awaiting-dangling`
（`get_runtime_status` 投影只有 running/pending 三个布尔，没有 `runtime.status` 与等待 executionId）、
`manifest-unreadable` / `dangling-registry-member` / `orphan-session-dir`（磁盘与注册表产物，
运行期无对应观测面）。另有四条只在**空闲**相位可判：`stuck-running-tool` / `stuck-streaming-block` /
`orphan-tool-call` / `empty-final-answer`——它们在跑的过程里全是正常态。

## 八、第 ③ 步的落地记录（2026-08-01，`report.mjs`）

现行用法看 [Agent Lab 产品接线](./agent-lab.md)；这里只记旧 v2 的**判决级
差异、抓到的东西与欠账**。

**落在两个文件而不是一个**（初稿只说「`report.mjs`（新）」）：`reportModel.mjs` = 归档→视图模型

- 判词表 + 数据缺口目录（全纯、零 HTML）；`report.mjs` = 转义 + SVG + HTML + 自包含断言 + CLI。
  一份写下来是 1478 行、两个主题，过了 code-standard §3.5 的 ~800 行信号。切在这条缝上还有一个
  硬理由：**转义与自包含扫描器必须同居一份**——拆开了「每段可见文本都走过同一个转义出口」就不再是
  本地可核的事实，而那正是零豁免扫描敢成立的前提。

**五条与 §二.3 初稿不同的实现判断**（实施者能动性，理由都在代码注释里）：

1. **自包含做成零豁免的机械断言，代价是渲染层要主动回避两处合法外链形态**。扫描分三面
   （全文禁 `http(s)://`；标签面剥掉文本节点后禁 `src=`/非锚点 `href`/`<link>`/`<iframe>`；脚本样式面
   禁 `@import`/`url()`/`fetch(`/`@font-face`）。为此：① 页面文本里的 URL 用 `<wbr>` 断开 scheme
   （URL 是**内容**不是请求，但一旦为「这条 http 是数据」开例外口子，就得判断，判断就会漏）；
   ② 内联 `<svg>` **不写 `xmlns`**（HTML 解析器会自动放进 SVG 命名空间，那条 URI 只有独立 .svg 才需要）。
   **标签面必须剥文本节点**，否则模型答复里一段 HTML 教学代码就会把整份报告判红。
2. **判词表里加了三条初稿没有的「口径诚实」规则**，因为真实数据逼出来的：`tool-count-inflated`
   （见下）、`no-ground-truth`（全部轮次判定为「待复核」时不许读成全过——旧探针形态归档
   `failedRounds` 同样是 0）、`failures-exceed-calls`。同理 `all-green` 加了 `passedRounds > 0` 前置。
3. **「没被看门狗盯过」与「盯了但没掐断」是两个态**。v1/v0 归档根本没有 watchdog 记录，结论条报
   「未掐断」就是把**没问过**说成**问过且没有**——这正是地基那批栽过的坑，所以它渲染成 `—`。
4. **`run.mjs` 顺手补了两处接线**：收尾体检的结论 stamp 回 `manifest.inspection`（此前只进 stdout 与
   评分卡账本，**归档自己答不出「这次体检出了什么」**）；跑分总结后自动出一页报告（best-effort，
   渲染失败只打一行，不许把一次真机跑分判失败——报告是读结论的方便，不是门）。
5. **工具总数不相加**（见下）。头条数字优先取评分卡账本里 inspect 的 `toolCallId` 去重计数，
   取不到才按序列形状选：累积口径取**峰值**、逐轮口径才相加。口径落款直接印在结论条的标签上
   （「工具调用（inspect 去重 / 累积口径峰值 / 逐轮相加）」）——数字来自哪条路，读的人得看得见。

**渲染这批历史归档时抓到的真问题（本批只报不修）**：`analyze.mjs::latestDebugToolSnapshot`
**没有按 `toolCallId` 去重**，而 `detectors.mjs::detectKernelProblems` 有、注释里还专门写过这个坑。
后果是 `diffDebugToolSnapshots` 的前缀匹配对不上、退化成整份返回，于是**逐轮 `health.firedTools`
变成含重复的全会话序列**：journey-project 一次跑分逐轮 `[14,26,36,…,205]`，相加 1106，而体检按
`toolCallId` 去重只有 **69**（16 倍虚高）。它同时污染三处——电池逐轮打印的 `tools=` 数字、
以 `health.toolCalls` 做地面真值的轮次、以及任何按轮相加的统计。
**不在本批修**：`latestDebugToolSnapshot` 同时是电池地面真值与「零工具失败」门的输入，改它等于动
门的语义，必须真机过一次 `friction` 才能确认没把合法轮次判红。报告侧的临时对策是三条：头条数字优先
取评分卡账本里 inspect 的去重计数、取不到才用序列**峰值**（绝不相加）；累积口径的归档**不画轮内工具块**；
出 `tool-count-inflated` 判词点名根因与补点。

**正确性证明 = 全量渲染回放，零发热**（并进 `bun tools/agent-lab/selfcheck.mjs` 第 ⑥ 段）：
磁盘上 **52 份历史归档**（v1-flat 46 / v0-array 6）逐份渲染，断言不崩、产物自包含、标签闭合、
降级诚实（`data-value="null"` ⇔ 显示 `—`，且缺面必须有「没有这项数据」块）；外加合成 fixture
（v2 满配命中 7 条判词 / v0 纯数组全面降级）、**扫描器负向自检**（8 种外链形态必须被抓到、3 种合法
形态不许误报——抓不到外链的扫描器等于没有）、**工具计数口径钉**（累积不许相加、逐轮独立会话不许被
误判成累积、有 inspect 去重计数时它优先）。四次变异测试确认这些门有牙：塞一个 `<img src="https://…">`
→ 106 处红；缺数据格子改成画 0 → 58 处红；累积口径改回相加 → 当场红；删掉「逐轮独立会话」判据
→ 当场红（36 次调用被缩成 6 次）。**第三、四条是补出来的**——第一版自检漏了聚合口径，
变异测试跑出 0 处不符才发现，那正是「没有断言的地方就没有保证」。

**欠账**：

- **零真机**：本批全程未启动 app、未跑任何电池。磁盘上还没有任何 v2 形状（`{manifest, rounds}`）的
  归档，所以「绝对时间轴 / 引擎与两个 SHA / 掐断账本 / `manifest.inspection`」这几块只在合成 fixture
  上验过，第一次 `friction` 跑完要拿真归档复看一遍。
- **视觉未过目**：本批只做了结构级校验（标签闭合、SVG 坐标不越界、无 `NaN`/`undefined` 漏出、
  深浅色都出 CSS 变量），没有在浏览器里真看过一眼。
- **对比集只做到并排**：`--matrix` 那步要的归一化指标（有效调用率、到首个有效动作的墙钟、
  失败形态分布）没做——不同执行体直接比总量没有意义，那是第 ④ 步的判决。
- **`--all` 一次渲 52 份**会出一页 1MB 级的 HTML，没做分页或懒渲染。
