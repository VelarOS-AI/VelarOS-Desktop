# Agent Lab 立包蓝图：Platform 里的独立测试系统

> **地位声明**：本文是「把跑分从 Desktop 的一堆 `.mjs` 变成 Platform 里一个独立包」的**形态判决**。
> 上游是 [agent-lab-harness-v2.md](./agent-lab-harness-v2.md)（v2 训练场判决，§六 的 ①②③ 已交付、
> ④⑤ 未做）——**本文接管 ④⑤ 并把它们放进包的分期里**，v2 文档的 §一~§五仍是现状与动机的权威描述。
> 边界裁决以 [kernel-contract.md](./kernel-contract.md) 为准（§12 九条法 / §15 五层 / §17 执行体）；
> 写码尺子仍是 [code-standard.md](./code-standard.md)。
>
> **本文只给判决与骨架，不含实现**。TypeScript 片段是**签名骨架**，不是可编译代码。
>
> **实现者能动性 mandate 适用**（[CLAUDE.md](../CLAUDE.md)）：本文是方向参考，开工实例的一手判断
> 更高。除「安全铁律」与「§9 否决清单」外皆可推翻；推翻后把新判决并回本文，不要让代码和文档
> 各说各话。

---

## 0. 一页判决摘要

| 问题            | 判决                                                                                                                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 包名            | **`@velaros-ai/agent-lab`**（否决 `bench` / `eval` / `harness`，理由见 §1.1）                                                                                                                               |
| 它是什么        | 「对 agent **连续旅程**的可复现测量与判决」的 host 中立内核：协议 / 探测器 / 判词与报告 / 统计 / 归档读写                                                                                                   |
| 它不是什么      | 不是驱动器、不是电池内容、不是产品运行时依赖、不是服务、不是单测框架                                                                                                                                        |
| host 无关怎么守 | **驱动器是端口不是实现**：包定义 `LabDriver`，Desktop 实现 `HooksDriver`。四个纯分区零 IO，全包禁网络（机械门）                                                                                             |
| 核心抽象        | `Journey / Leg / Trial / Job / Detector`——**Journey 是一个 Trial 的内部结构，不是 N 个 Trial**，这是形态铁律的类型表达                                                                                      |
| 现有资产        | **重做，不搬家**（产品负责人 2026-08-01 裁决）：能力在包里重新实现，旧件当参考与对照基准；验收后**删掉 `tools/agent-lab/` 整个目录**（含 16 块电池）。52 份历史归档**原地不动**，是对照与趋势的原料         |
| 多执行体        | `LabDriver.waitSettled` 下沉——**空闲判定是引擎的私有实现，不是 lab 的共享逻辑**                                                                                                                             |
| 统计第一版      | 只做三件：**丢弃账（attrition）/ 失败形态分布 / 基线三态**。pass^k、聚类 bootstrap、功效分析全部推迟                                                                                                        |
| 论文数据        | 四臂已在，数据源仍是 residency 迁移账本（**不新建第二套**）；补 `peakTokens` + 逐 epoch 序列 + cache 四分账                                                                                                 |
| 生态认证        | 这一版只留三条接缝（Journey 可序列化 / Driver 公开 / 归档形状公开）+ 一条现在就守的纪律（`journeyVersion` bump 门）；注册表与机器人**明确推迟**                                                             |
| 第一版底线      | **重做但不扩范围**（不加新指标、不做对比矩阵、不做论文图表）。验收 = 新实现吃全量语料与**尚未删除的旧实现**逐份比对，**每一处不一致都要进清单并给判决**——没有「大致一致」这个结论。四条验收线全过才删旧目录 |

---

## 1. 包名与边界（问题 ①）

### 1.1 包名：`@velaros-ai/agent-lab`

三个候选被否决，理由都是 §12 法一的「禁止同名异义」与本仓踩过的**子串误伤**坑：

| 候选                  | 否决理由                                                                                                                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@velaros-ai/bench`   | `bench` 是 `workbench` 的子串。本仓有 `workbench-*` 命名数十处、独立仓 VelarOS-Workbench、`workbench-editor` 空间——一次 `grep bench` 或一次批量改名就会误伤。本仓已经因为 `run_command` ⊂ `project:run` 踩过同型的坑 |
| `@velaros-ai/eval`    | 与 `@velaros-ai/project/testing` 的 `WorkspaceEval*`（工作区步骤回放器）同名异义；`eval` 本身在 JS 语境里是另一件事                                                                                                  |
| `@velaros-ai/harness` | 与 `docs/harness/`（AI 接手任务的四步协议）同名异义——同一个词在仓内两个不相干含义，正是法一禁的                                                                                                                      |

选 `agent-lab` 的三条理由：① 用户和 CLAUDE.md 已经在用这个词（"跑分/agent-lab"），零重新学习成本；
② 概念精确——被测体永远是「一个 agent 在一个宿主里推进任务」，不是模型也不是纯函数；
③ 前缀不与 `@velaros-ai/agent` 冲突：arch-guard 现有的包边界判据一律用
`specifier.startsWith('@velaros-ai/agent/')`（**带尾斜杠**），`@velaros-ai/agent-lab` 不会被误匹配
（立包时须复核这条仍成立，见 §8 P0 清单）。

### 1.2 它是什么

**一句话**：把「一次 agent 连续旅程的磁盘产物」变成「可复现的结论」的那套纯逻辑。

四个分区（门面收口，法三——对外只有这四个入口，内部原子是实现细节）：

```
@velaros-ai/agent-lab                # 门面：re-export 下面四区的公开面
  /protocol   零依赖、零 IO：Journey/Leg/Trial/Job/Budget/Observation/Finding/
              FailureClass/RunArchive 的类型与边界解析器（zod / ForgivingSchema 口径）
  /detect     纯函数探测器内核 + 相位门 + 阈值 + 信号抽取（现 detectors.mjs + analyze.mjs）
  /report     归档 → 视图模型 → 规则化判词 → 自包含 HTML（现 reportModel.mjs + report.mjs 渲染面）
  /archive    归档形状兼容读（v0/v1/v2/v3 单一读侧入口）+ 成绩长表 + 趋势账
```

### 1.3 它不是什么（五条，逐条是可执行的禁令）

1. **不是驱动器**。包里不认识 velar-hooks、Electron、HTTP、SSE、`abort_session`。任何"怎么把命令发给
   被测体"的知识都在 Desktop。
2. **不是电池内容**。包里不认识 `system` / `project` / `browser` 这些**具体**空间、不认识 `project:edit`
   这些具体工具名、不认识 velar 的提示词。`SpaceId` 在包里是 `string`（Desktop 侧才是闭集）。
3. **不是产品运行时依赖**。产品运行树 `src/{main,renderer,preload,shared,mods}/**` **禁止** import
   它——只有隔离的 `src/devtools/agent-lab/**` 与 CI 脚本能 import。这条做成 arch-guard 检查（§1.5）。理由：测量工具进了产品依赖树，就会有人开始
   在产品代码里"顺手调用一下探测器"，然后探测器的演化被产品兼容性绑架。
4. **不是服务**。它不常驻、不监听端口、不属于 `kernel/serve`。将来 `velaros serve` 若要暴露跑分端点，
   那是 `serve-host` 侧的一个 adapter 消费本包，不是本包长出网络面。
5. **不是单测框架**。仓库不设单测层这条没变（CLAUDE.md）。本包的产出是**旅程级的可复现结论**，
   不是断言库。

### 1.4 与既有包的关系

| 包                               | 关系                                                               | 判决                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@velaros-ai/agent`              | **零依赖，双向禁 import**                                          | 测量者依赖被测者 = 测量口径随被测者演化而漂移，而且把 lab 拽进产品依赖树。**lab 只认磁盘/线上的 JSON 形状，不认 agent 的内存类型**——归档是跨版本、跨进程、跨执行体的，内存类型不是 |
| `@velaros-ai/core`               | 允许依赖（`AppError` / `Nullable` 等基础原语）                     | 它只提供无领域语义 primitives，依赖它不引入业务耦合                                                                                                                               |
| `kernel/serve` / `kernel/client` | 无关系                                                             | 见 §1.3 第 4 条                                                                                                                                                                    |
| `@velaros-ai/project/testing`    | **无关系，且要划清**                                               | 那是工作区内部的步骤回放器（`runWorkspaceEval`），与本包同名不同义。立包时在两边注释里互相点名，防止后人合并                                                                       |

**为什么 `@velaros-ai/agent` 那条禁令是双向的**：反向（agent import lab）更危险——那会让产品代码里
长出"为了跑分而存在的分支"，而跑分的第一原则是**被测体不知道自己在被测**。

### 1.5 为什么住 Platform 而不是留 Desktop

三条，缺一不可：

1. **纯函数内核已经被证明 host 中立**。`selfcheck.mjs` 现在就在做离线等价性回放（246 个会话目录 +
   53 份内核归档，与重构前实现逐字相同）——它跑的时候 app 根本没启动。**能离线跑完的东西，按定义
   就不需要 host。**
2. **终局要给外部消费者**。「万物皆 mod」的生态认证要求 mod 作者能写旅程、能读归档形状。
   `tools/` 下的脚本不可发布；包可以。
3. **与 Desktop 运行时零耦合**。它现在住 Desktop 只是历史位置（跑分工具跟着被测对象长在一起），
   不是归属判据。按 [package-extraction-map.md](./package-extraction-map.md) §3 的判据看：探测器
   认识的是「转录块 / 工具调用 / 轮次 / 归档」——这些是**协议词汇不是宿主词汇**。

反过来必须承认：**驱动面、电池内容、清理器是彻底 host 相关的**，它们留 Desktop 不是妥协，是正确归属。

### 1.6 host 无关这条怎么机械地守

三道门（都做进 Platform 自持的 `check:agent-lab-arch`，本仓 arch-guard 加一条反向门）：

| 门                     | 判据                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **纯区零 IO**          | `/protocol` `/detect` `/report` 三区禁 import 任何 `node:*`（含 `node:fs`）。理由：这三区是「同一份产物 → 同一份结论」铁律的实施域，一旦能读盘就能读到时钟、环境变量、别的文件 |
| **全包禁网络与子进程** | 全包禁 `fetch` / `node:http(s)` / `node:net` / `node:child_process` / `execFile*` / `spawn*`。`/archive` 是唯一允许 `node:fs` + `node:path` 的分区                             |
| **产品不许消费**       | Desktop 侧：`src/**` 禁 import `@velaros-ai/agent-lab*`（§1.3 第 3 条的机械表达）                                                                                 |

**这三道门是本包的身份证明**。没有它们，半年后 lab 里会长出一个"顺手 fetch 一下 hook"的函数，
然后 host 无关就只剩文档里的一句话。

---

## 2. 核心抽象（问题 ②）

### 2.1 借鉴谁、改造哪里

底子取 **Inspect AI**（UK AISI）的分层：`Dataset → Task → Solver → Scorer`，因为它是公开可读的最成熟
一套（`EvalLog` schema、五类 limit、Hooks 生命周期、扩展点分类，全部有官方文档），而且它的六类扩展点
与我们的系统边界**一一对得上**（Model APIs↔执行体、Components↔旅程与探测器、Sandboxes↔空间准备、
Approvers↔确认卡策略、Hooks↔掐断与遥测、Filesystems↔归档存储）。

补两处：**Harbor** 的 `Trial / Job` 命名（一次尝试 / 一批尝试），**τ²-bench** 的 `reward_basis`
（哪些判据参与判过是**显式声明**，不是隐式全体）。

**必须改造的一处，也是本系统与业界的真实分歧**：

> 业界主流的 Task = 「一次独立运行」，环境每次重建。
> 我们的形态铁律 = 「**同一会话持续推进一个任务的连续旅程**」，状态一路带下去。

这不是我们没对齐业界，是**被测对象不同**：业界测「模型 + 通用脚手架在干净沙箱里的能力」；我们测
「一个长时间运行的宿主 + 它的会话/上下文/工具/空间语义」。而这个宿主最贵的那类缺陷——会话锁死、
陈旧 chunk、压缩后行为漂移、并发会话丢答案、模式粘性丢失——**只在长时间运行的实例上才出现**。
重建初态恰好把我们最想抓的东西抹掉。

学术上这条也不是土办法：ChainWorld（2026-06）把原子任务串成 347 条长度 2–4 的链，实测
**multi-turn 顺序揭示比 single-turn 一次性给出更能暴露会话管理类失败**（原文的失败形态是
"进度碎片化"与"后段回合脱离"）——正是我们 watchdog 想抓的那类。HORIZON（2026-04）的七类失败法里
有四类（历史误差累积 / 灾难性遗忘 / 记忆上限 / 错误前提）**只有连续旅程才测得到**。

### 2.2 五个概念

```ts
// ── @velaros-ai/agent-lab/protocol ──────────────────────────────────────────

/**
 * 一条**连续旅程**的定义。形态铁律的类型表达：legs 之间共享同一个会话，
 * 上一段的副作用是下一段的前提——所以 Journey 不是 Leg 的集合，是 Leg 的**序列**。
 */
interface Journey {
  readonly id: string
  /** 改动**可能影响结果**就必须 bump（机械门，见 §7.3）。不 bump 会让历史账静默对不上。 */
  readonly version: number
  readonly space: SpaceId // 包里就是 string；闭集是 Desktop 的事
  readonly budget: Budget
  readonly setup: JourneySetup | null // 声明式前置条件（工作区形态 / 清洁要求 / oracle 锚）
  readonly legs: readonly Leg[]
}

/** 旅程里的一段推进。**不叫 round**——round 在现有归档里已经是「产物」，这里是「定义」。 */
interface Leg {
  readonly id: string
  readonly prompt: string | ((ctx: LegContext) => string)
  readonly weight: number // 不等权：关键里程碑权重高
  readonly blocking: boolean // 挂了以后续 leg 还有没有意义（决定提前收尾）
  readonly budget: Partial<Budget> | null
  /** oracle 路径的调用数，用作「步骤效率」的分母；null = 该 leg 不测效率 */
  readonly expectMinToolCalls: number | null
  verify(ctx: LegContext): Promise<LegOutcome> | LegOutcome
}

type LegOutcome =
  | { readonly kind: 'pass'; readonly credit: 1 }
  | { readonly kind: 'partial'; readonly credit: number; readonly reason: string }
  | {
      readonly kind: 'fail'
      readonly credit: 0
      readonly failureClass: FailureClass
      readonly evidence: string
    }
  /** 环境坏了，不是 agent 失败：**不进分子也不进分母**，进 drops 账。 */
  | { readonly kind: 'void'; readonly cause: AttritionCause; readonly detail: string }

/** 一次「(journey × executor × arm × replicate)」的执行 = **一个会话的一生**。 */
interface Trial {
  readonly journeyId: string
  readonly journeyVersion: number
  readonly executor: ExecutorId
  readonly arm: string | null // 治理实验臂；非实验跑分恒 null
  readonly replicate: { readonly index: number; readonly ofK: number; readonly groupId: string }
}

/** 一批 Trial 的笛卡尔积与调度。对比矩阵 = 一个 Job。 */
interface Job {
  readonly id: string
  readonly trials: readonly Trial[]
  readonly concurrency: number
  /** 幂等续跑的作用域（抄 Inspect 的 eval_set：log_dir 就是身份）。45 分钟的门中途崩了要能接着跑。 */
  readonly archiveDir: string
}
```

**`Trial` 是统计单元里的 cluster**（§5.3）。一条旅程里的 N 个 leg 天然强相关（前一段炸了后面全跟着炸），
把 leg 当独立样本算标准误会严重低估误差、把噪声当回归。

### 2.3 预算：五类上限，主单位是工具调用数

```ts
interface Budget {
  /** 主预算单位。抄 MCP-Atlas：「工具调用数」比「轮数」是更好的预算单位。 */
  readonly toolCalls: number | null
  /** **工作时长**（模型生成 + 工具执行），不含等确认 / 等窗口就绪。 */
  readonly workingMs: number | null
  /** 墙钟兜底。与 workingMs 分离是关键：我们驱动真机，会有大量非工作等待。 */
  readonly wallClockMs: number | null
  readonly tokens: number | null
  readonly legs: number | null
}
```

**「超预算」是一个独立失败类，与「打转」分开**。现在 watchdog 只有「本次等待窗口内的增量」一个维度，
那是**打转检测**不是**预算**：打转是提前掐断省时间，预算是硬上限。两者都要，语义不许混。

**为什么现在就要有预算**：这是跨执行体对比成立的硬前提（Harness-Bench 的四条件之一是"共享预算"）。
不对齐预算就出对比矩阵，矩阵是假的。

### 2.4 观测与探测器

```ts
/** 归一化观测：driver 把各家格式抹平成同一形状后交给探测器。**归一化在 driver，不在探测器**。 */
interface Observation {
  readonly phase: 'archive' | 'idle' | 'running'
  readonly transcript: readonly TranscriptBlock[] | null
  readonly kernelTurns: readonly KernelTurn[] | null
  readonly runtime: RuntimeSnapshot | null
  /** 哪些面**没被观测到**（不是"观测到没问题"）。这是本系统最容易搞错的一格，见 §4.3。 */
  readonly unobserved: readonly ObservationFace[]
}

type Detector = (input: Observation, ctx: DetectorContext) => readonly Finding[]

interface Finding {
  readonly detector: DetectorId
  readonly severity: 'fail' | 'warn' | 'info'
  readonly failureClass: FailureClass
  readonly summary: string
  /** **新增字段**：指回证据（转录块 / 工具调用 / 轮次）。现在的判词只说「打转了」，不说「哪三轮」。 */
  readonly references: readonly ObservationRef[]
  readonly evidence: Readonly<Record<string, unknown>> | null
}
```

相位门（`archive` / `idle` / `running`）原样保留——它是现有实现里最不该被重写的一条：
缺了它，正常运行会被报成故障、电池会被全掐死。

### 2.5 判据合成：显式声明，不是隐式全体

抄 τ²-bench 的 `reward_basis`：**哪些探测器参与"判过"必须显式声明**。现在是隐式全体，
后果是新增一个探测器就可能悄悄把历史绿的旅程判红。

```ts
interface JourneySetup {
  /** 参与「过/不过」判定的探测器（其余只记账、只进报告）。 */
  readonly gatingDetectors: readonly DetectorId[]
  readonly workspaceShape: WorkspaceShape | null
  /** 环境清洁的前置断言（ABC T.4：新任务前必须彻底清理遗留状态）。 */
  readonly hygiene: HygieneRequirement | null
}
```

### 2.6 插件点清单（哪些是、哪些明确不是）

| 是插件点             | 形态                    | 谁来实现                                 |
| -------------------- | ----------------------- | ---------------------------------------- |
| `LabDriver`          | 接口                    | Desktop（hooks）/ 将来 engine / 将来外部 |
| `Detector`           | 纯函数 + catalog 条目   | 包内置为主；外部可注册                   |
| `Journey`            | 数据 + 一个入口函数     | Desktop 电池；将来 mod 作者              |
| `VerdictRule`        | 纯函数（观测 → 判词）   | 包内置为主                               |
| `Metric` / `Reducer` | 纯函数（Trial 集 → 数） | 包内置                                   |

| **明确不是**插件点         | 为什么                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------- |
| 归档形状                   | 单一权威源。可扩展（只加字段）但不可替换                                                           |
| 预算语义                   | 各家自定义预算 = 对比矩阵作废                                                                      |
| 相位门                     | 探测器可以新增，"什么相位能判什么"是系统性质不是策略                                               |
| 自包含 HTML 的转义与扫描器 | 现有判决：转义与扫描器**必须同居一份**，否则"每段可见文本都走过同一个转义出口"不再是本地可核的事实 |

---

## 3. 现有资产逐件判决（问题 ③）

> **2026-08-01 裁决后的读法**：产品负责人定了**重做而非搬家**，做完删掉 `tools/agent-lab/`（§8、§10）。
> 因此下表里「进包」一律读作**「这块能力由包重新实现，旧件是参考与对照基准」**，
> 「留 Desktop」一律读作**「这块 host 知识要在新实现里有对应的一格，但不是照抄」**——
> 终局是 `tools/agent-lab/` 整个目录消失。
> **表本身仍然有效**：它是「哪些是 host 知识、哪些不是」的边界清单，那条边界与搬不搬家无关。
> 两处例外，改判如下：
>
> - **16 块电池**：原判「一行不改」作废 → 按 §2 的 `Journey` **重建**（§8 P0 第 5 条，本批最大工作量）。
> - **§3.3 的 `toolCallId` 去重 bug**：原判「逐字搬过去不修」作废 → **重做时直接做对**，
>   并按 §8 验收线第 3 条登记为「故意改判据」。

### 3.1 逐件表

| 件                       | 行数      | 判决                                          | 理由与注意                                                                                                                                                                                                             |
| ------------------------ | --------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `detectors.mjs`          | 491       | **能力进包 `/detect`，重新实现**              | 它是本系统最有价值的资产，也是唯一有正确性证明（selfcheck 等价性回放）的部分。重做时**判据默认照抄语义**——每一处故意改动都要进 §8 验收线第 3 条的清单，因为它会让 52 份历史归档在那一维上断档                          |
| `analyze.mjs`            | 86        | **能力进包 `/detect`，重新实现**              | 与 detectors 同类（纯函数信号抽取）。**§3.3 那个 bug 重做时直接做对**（登记为故意改判据）                                                                                                                              |
| `reportModel.mjs`        | 704       | **进包 `/report`**                            | 视图模型 + 17 条判词表 + 数据缺口目录，全纯                                                                                                                                                                            |
| `report.mjs`             | 809       | **渲染面进包 `/report`；CLI 留 Desktop**      | 转义 + SVG + HTML + 自包含断言必须整体搬（同居判决）；`--all` / `--out` 这类 CLI 参数解析留 Desktop 薄壳                                                                                                               |
| `manifest.mjs`           | 304       | **劈两半**                                    | `runReportView` / 形状兼容 / manifest 类型 → 进包 `/archive`；`gitIdentity`（`execFileSync git`）与 `probeRunEnvironment`（hook 探测）→ **留 Desktop**。这正是 §1.6 禁令的具体落点                                     |
| `watchdog.mjs`           | 244       | **劈两半**                                    | 阈值判定与「本次等待窗口内的增量」差分（纯）→ 进包 `/detect`；采样节奏、`abort_session` 动作、进程内账本 → 留 Desktop（driver 侧）。**增量差分那条判据必须整体搬走**——它是本批最容易写错、也最容易在真机上灾难化的一条 |
| `selfcheck.mjs`          | 682       | **进包**，语料路径参数化                      | 包里带**合成 fixture**（可提交、CI 可跑）；真实语料（246 会话 / 52 归档）仍在 Desktop 本机，用 `--corpus <dir>` 指。**这条是 P0 的验收工具，不是搬完再说的事**                                                         |
| `inspect.mjs`            | 232       | **劈两半**                                    | 三个输入面的读取（磁盘会话目录 / `get_debug` / 注册表）是 host 相关 → 留 Desktop，成为 driver 的 `collect()`；汇总与判定已下沉 detectors → 进包                                                                        |
| `scoreboard.mjs`         | 184       | **进包 `/archive`**，路径参数化               | 第一版**保留现行行形状**（长表改造是 P4）。历史 `history.jsonl` 老行没有身份字段，与新行只能比数字趋势——这条现状不动                                                                                                   |
| `client.mjs`             | 301       | **留 Desktop**，改造成 `HooksDriver`          | 它是驱动面本体：endpoint 发现、Bearer、健康感知重试、`bridge_ping` 自愈、`waitIdle`。全是 host 知识                                                                                                                    |
| `run.mjs`                | 245       | **留 Desktop**                                | 调度 + spawn 电池 + 收尾体检 + 评分卡接线。将来 Job 调度可上移（P4），第一版不动                                                                                                                                       |
| `suites.mjs`             | 92        | **留 Desktop**                                | 套件注册表是 host 内容                                                                                                                                                                                                 |
| `clean.mjs`              | 130       | **留 Desktop**                                | 认识 Electron userData 与本仓会话目录布局                                                                                                                                                                              |
| 16 块电池                | ~1.9 万行 | **按 §2 的 `Journey` 重建（本批最大工作量）** | 它们认识空间名、工具名、velar 提示词——那部分知识要保留；但会话 id / 空间轴 / 工程路径**写死在各自文件里**，没有「按 (空间, 执行体) 建会话」的共享接缝，而那正是 P2 对比矩阵的前置。重做时把这条接缝做出来              |
| 52 份历史归档            | —         | **原地不动，不迁移、不重写、不补字段**        | 历史档不修实。改它等于伪造历史                                                                                                                                                                                         |
| `runs/` 下的会话目录语料 | —         | 留本机，不进包、不提交                        | 语料含真实会话内容                                                                                                                                                                                                     |

### 3.2 历史归档兼容：v3 只加不改

现有 `runReportView()` 兼容三种形状（v2 `{manifest, rounds}` / v1 `{sessionId, passed, total, records}` /
v0 纯数组）。判决三条：

1. **`runReportView` 整体进包，并且永远是唯一读侧入口**。别在别处再写第二遍形状判断。
2. **v3 是 additive-only**：只允许**新增顶层可选字段**（`drops` / `usage` / `context`），
   不允许改任何既有字段的语义或类型。理由：52 份历史归档是回归分析的全部语料，改语义等于把它们作废。
3. **历史归档不补字段**。v1/v0 归档缺 `drops` 就是**没被问过**，报告必须渲染成 `—` 而不是 0。
   这是现有 §八 判决三（「没被看门狗盯过」与「盯了但没掐断」是两个态）的直接延续——**本系统最容易
   犯的错就是把"没数据"读成"没问题"**。

```ts
interface RunArchive {
  readonly manifest: RunManifest // v2 原样 + 三格新增（§5.2 / §6.2）
  readonly rounds: readonly RoundRecord[] // 名字不改：历史兼容优先于命名洁癖
  readonly drops: DropsManifest | null // 新增
  readonly usage: UsageAccount | null // 新增：input/output/cacheRead/cacheWrite/reasoning
  readonly context: ContextAccount | null // 新增：peakTokens + 逐 epoch 序列
  // …电池自有字段（governance / findings / inspections …）原样保留
}
```

### 3.3 一件必须单独排期的存量 bug

`analyze.mjs::latestDebugToolSnapshot` **没有按 `toolCallId` 去重**，而 `detectors.mjs` 有。后果是逐轮
`health.firedTools` 变成含重复的全会话序列（journey-project 一次跑分相加 1106，去重只有 69，**16 倍虚高**），
污染三处：电池逐轮打印的 `tools=`、以 `health.toolCalls` 做地面真值的轮次、任何按轮相加的统计。

**判决（2026-08-01 改判）**：重做时**直接做对**（按 `toolCallId` 去重），并按 §8 验收线第 3 条
**登记为「故意改判据」**——这是重做相对搬家的一处净收益。

**但前置没变**：修它会动「零工具失败」门的语义，**必须真机过一次 `friction` 确认没把合法轮次判红**，
才算这条收下。历史归档在这一维上的数字会变（journey-project 那份从相加 1106 变成去重 69），
趋势断档要在 CHANGELOG 里写明。报告侧现有的三条临时对策（优先取去重计数 / 取不到用峰值绝不相加 /
出 `tool-count-inflated` 判词点名根因）在新实现里可以撤掉——**根因修好之后留着对策就是第二套真相**。

---

## 4. 多执行体（问题 ④）

### 4.1 接缝：`LabDriver`

```ts
interface LabDriver {
  readonly id: ExecutorId // 'velar' | 'codex' | 'claude-code' | string
  capabilities(): Promise<DriverCapabilities>
  identity(): Promise<ExecutorIdentity> // cliVersion / provider / model / contextWindow
  /** **按 (空间, 执行体) 建会话**——这就是现在缺的共享接缝：会话 id 与空间轴不再写死在电池脚本里 */
  openSession(spec: SessionSpec): Promise<SessionHandle>
  send(handle: SessionHandle, text: string): Promise<void>
  /** ★ 空闲判定由适配器提供，不是 lab 内置的 if-else */
  waitSettled(handle: SessionHandle, budget: Budget, watch: WatchHooks): Promise<SettleOutcome>
  /** ★ 转录归一化也由适配器提供：把各家格式抹平成同一个 Observation */
  collect(handle: SessionHandle): Promise<Observation>
  abort(handle: SessionHandle, reason: string): Promise<void>
  closeSession(handle: SessionHandle): Promise<void>
}

type SettleOutcome =
  | { readonly kind: 'settled'; readonly observation: Observation }
  | { readonly kind: 'awaiting-input'; readonly observation: Observation }
  | { readonly kind: 'aborted'; readonly by: DetectorId; readonly reason: string }
  | { readonly kind: 'budget-exhausted'; readonly limit: keyof Budget }
  | { readonly kind: 'timeout' }
  /** 环境不可用 —— **不是 agent 失败**，进 drops 账（ABC T.3：API 中断应终止评测而不是记失败） */
  | { readonly kind: 'unavailable'; readonly cause: AttritionCause }
```

### 4.2 那个坑的真解法

已知坑：**engine 会话的 stream 走引擎协调器（`EngineExecutionCoordinator`）、不产 agent 事件，
等待/空闲判定不能沿用内部那套。**

判决：**这不是缺陷，是接口的一格**。`waitSettled` 与 `collect` 下沉到 driver 之后，"内部走 agent 事件
栅栏、engine 走协调器信号"就从"要绕开的坑"变成"两个实现"。这与我们已经做对的事同构——`detectors.mjs`
已经有「形状归一化 + 相位门」，相位门本来就该是适配器实现的接口，不是核心里的分支。

同时要注意 [kernel-contract.md](./kernel-contract.md) §17 裁决三已经定了：方言适配器把引擎事件
**直译成 `AgentEvent` 子集 + 单调 seq**，渲染卡片全复用零第二渲染路。所以真正要核实的不是"有没有事件"，
而是**hook 控制面对 engine 会话的四个投影各自返回什么**。

### 4.3 P2 的第一件事：能力核实，不是写代码

开工顺序上，engine driver 的**第一件事是核实**，不是实现：

| 投影                   | 要核实的                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| `get_runtime_status`   | engine 会话的 `running` / `hasPendingConfirmation` / `hasPendingInput` 是否真实反映协调器状态 |
| `get_transcript`       | assistant 标识栅栏是否成立（现有 `waitIdle` 的完成证据靠它）                                  |
| `get_debug`            | 内核轮投影对 engine 会话有没有内容（工具调用与参数是同参重试判据的命脉）                      |
| `resolve_confirmation` | 引擎原生审批能不能经这条路放行（§17 裁决五：不可恢复时 fail-closed，禁伪装可批）              |

核实结果**写成 `DriverCapabilities` 的声明**，拿不到的面显式标 `'none'`，探测器据此把该面记进
`Observation.unobserved`：

```ts
interface DriverCapabilities {
  readonly observes: Readonly<Record<ObservationFace, 'full' | 'partial' | 'none'>>
  readonly settleSignal: 'agent-events' | 'coordinator-idle' | 'process-exit'
  readonly canApproveInline: boolean
  readonly canAbortMidRun: boolean
}
```

**为什么这条是死活线**：如果 engine 会话的 `get_debug` 是空的，而探测器把"零工具调用问题"读成"很干净"，
那 codex 就会在对比矩阵里**因为观测不到而显得更健康**。这是能把整个对比结论反过来的错误。

### 4.4 对比的三条铁律（写死，不许下一个人放宽）

1. **一次只换一个因子**。控制实验实测：同一个模型下**只换 scaffold 就能移动 28 个百分点**，超过前沿
   模型之间的差距（[Scaffold Effects on GAIA](https://arxiv.org/html/2606.08529)）。而 `--engine` 开关
   同时换掉 scaffold + 模型 + 工具面 —— 这种 run 的结论**只能写成「整机形态差」，不许写成
   「codex 比内部 agent 强」**。要比能力就固定 scaffold 换模型，要比 scaffold 就固定模型。
2. **主口径用 output tokens + 每正确单位成本**，input 侧另记四分账（cacheRead / cacheWrite 必须分开）。
   理由：各家 prompt caching 计费口径不一致，provider 报的 total 不可比；而我们自己有"dynamic 层去易变
   字段保护前缀缓存"这类专门为缓存做的设计，不分开记就没法证明它有没有生效。
3. **三切片必出**：`primary`（全部）/ `robust`（剔除 provider 错误与门控拒绝）/ `intersection`
   （两臂都跑完的旅程 = 真正的配对集）。外部引擎跑挂概率高，没有 robust 切片会把
   "codex CLI 装不上"记成"codex 能力差"。

结论落点仍是 v2 文档定的那条：**差在哪一类失败**，不是谁分高。

---

## 5. 统计严谨性（问题 ⑤）

### 5.1 先说一条会改变形状的算术

以「16 块电池的 pass/fail」为单位，**任何显著性结论都不可能成立**。按标准功效公式代入合理参数
（任务难度异质、配对相关 0.5、α=0.05、β=0.20），n=16、K=3 重复下最小可检出效应约 **25 个百分点**；
要检出 5 个百分点需要数百个任务级单位。而 friction 一轮 45 分钟，K=5 就是近 4 小时。

**所以第一版不做显著性检验，并且在报告里显式声明不做**——这是诚实，不是缺失。编一个 p 值比没有 p 值更坏。

同时这条算术指出了唯一出路：**把测量单位从"电池"下沉到"leg / 工具调用 / 失败实例"**，n 从 16 变成数百。
这也是为什么 §2.2 的 `Leg` 要带 `weight` / `credit` / `failureClass` —— 不是为了好看，是为了让统计有分母。

### 5.2 第一版只做三件（都是零额外跑分成本的）

**① 丢弃账（drops manifest / attrition）**

现在 watchdog 掐断的轮次、bridge 重试后作废的轮次，进不进分母是**隐式约定**。
审计过 50 个 agent 研究仓库的结论是：没有一个在报分数时同时报 failed / errored / skipped 的运行，
而**只改报告规则（不改行为）就能让分数变化最大 20.9 个百分点、并翻转排名**
（[Rollout Cards](https://arxiv.org/abs/2605.12131)）。我们现在**无法证明自己 52 份历史归档的口径一致**。

```ts
type AttritionCause =
  | 'provider-error' // 5xx / 限流 → 不算 agent 失败
  | 'feature-gated' // 内测门拒（FEATURE_GATED）
  | 'driver-unavailable' // app 没跑 / hook 桥断 / 重启窗口
  | 'harness-error' // lab 自身炸了
  | 'watchdog-abort'
  | 'budget-exhausted'
  | 'operator-abort'

interface DropsManifest {
  readonly counts: Readonly<Record<AttritionCause, number>>
  readonly entries: readonly {
    readonly legId: string
    readonly cause: AttritionCause
    readonly detail: string
  }[]
  /** 分母口径的显式声明：哪些 cause 进分母、哪些不进。**不许隐式。** */
  readonly denominatorPolicy: Readonly<Record<AttritionCause, 'counted' | 'excluded'>>
}
```

**② 失败形态分布作为主指标**

n=16 下总分做不了统计，但**失败形态分布**是一个十几维的向量，每次跑分产出几十个失败实例——
样本量从 16 变成几百。而且它直接指向优化动作（差在工具选择就去优化常驻集，差在长链保持就去优化治理）。

这条上我们相对业界有**真实优势**：MAST（1600+ trace，14 类）与 TRAIL（148 trace / 841 错误）都靠
LLM judge 归类，与人工一致率 κ≈0.77–0.84；**我们的 19 个探测器是纯函数，κ=1.0**。方案里要写明这一点。

失败类闭集（v1 提案，12 类五组，**闭集不是开放枚举**）：

| 组     | 类                                                                               | 对应的既有探测器 / 真实 bug                                       |
| ------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 打转   | `loop.tool-retry` / `loop.toolmap-read` / `loop.turn-density`                    | 三个 loop 探测器                                                  |
| 卡死   | `stall.streaming-block` / `stall.running-tool` / `stall.orphan-tool`             | 三个 stall 探测器 + 会话锁死史                                    |
| 契约   | `contract.placeholder-leak` / `contract.protocol-leak` / `contract.empty-answer` | 三个泄漏/空答探测器                                               |
| 上下文 | `context.estimate-insane` / `context.truncation` / `context.recall-miss`         | 估算异常 + 截断 + 召回未命中                                      |
| 未分类 | `unclassified`                                                                   | **它本身是红旗**：报告必须单列并计数，未分类比例上升 = 闭集该扩了 |

`unclassified` 这一格是刻意的——本仓已经有「闭集第六例」类型的欠账，开放枚举会让新失败静默消失。

**③ 基线三态**

抄 MCP 官方 conformance 的退出码模型，三条规则：

```ts
type BaselineVerdict =
  | { readonly kind: 'green' }
  | { readonly kind: 'regression'; readonly added: readonly FindingKey[] } // 基线外新增 → 红
  | { readonly kind: 'stale-baseline'; readonly disappeared: readonly FindingKey[] } // 基线内消失 → **也红**
```

即：**基线不是一个分数，是一张已知失败清单**。清单外新增 = 红；清单内某项修好了 = 也红（逼你更新基线）。

**这条直接解本仓的既有欠账「arch-guard 基线机制既能误红也能误绿」**——第三条规则就是补误绿那个洞。
而且它比"分数不许下降"健壮得多：对噪声不敏感（分数波动不触发），对进步不宽容（修好了必须登记）。

### 5.3 后面留什么

| 期   | 做什么                                                                                                     | 前置                                                                                                                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2   | **配对差 + 聚类标准误**（cluster = Trial）。比较两个执行体时对**同一条旅程做差**，不拿两边总体通过率相减   | 对比矩阵要用它；不做聚类会把 CI 算窄、把噪声当回归。**cluster 必须是 Trial 不是 leg**                                                                            |
| P2   | **自适应重复采样**：只对判定落在临界区的旅程重跑，不全量 K 倍                                              | 全量 K=5 是 4 小时                                                                                                                                               |
| P3   | **pass^k（k=3）只用于致命形态**：会话 brick / watchdog 掐断 / 零调用失败。这几类的"偶发"与"稳定"是两回事   | —                                                                                                                                                                |
| P3   | **中位难度筛选**：只保留历史通过率落在 [0.30, 0.70] 的旅程进"区分度门"，恒过的降级 smoke、恒挂的进 backlog | `history.jsonl` 已有历史通过率，数据现成。可望砍掉近半跑分时长而保住排序                                                                                         |
| 不做 | 功效分析定 n                                                                                               | 旅程数由"产品有几个空间、几条真实路径"决定，不是可自由采样的题库。这条公式只用来**自我限制**（n 不够时报告里必须写"本矩阵不足以判定 X 与 Y 的差异"），不用来规划 |

---

## 6. 论文数据：上下文治理实验（问题 ⑥）

### 6.1 现状比想象的好：四臂与账本都已经在

`journey-governance.mjs` 已经是「论文口径测量仪」，已产出：`arm` / `cap` / `epochCount` /
`avgEpochSavingPercent` / `needleRetentionPercent` / `needleByDepth` / `orderPreserved` / `fabricated` /
`faults` / `migrations` / `migrationsByCause` / `migrationTokensSaved` / `distillAcceptRate` /
`cacheObservable` / `cacheReadTokens` / `cacheHitPercent` / `tokens`。

**数据源判决不变**：这些的上游是 [context-governance-v2-design.md](./context-governance-v2-design.md)
的**驻留账本与迁移事件**（Platform 侧 `packages/agent` 的 residency 分区）。lab **只做投影与渲染，
不新建第二套数据源**。`cacheObservable` 那条注释里的诚实口径（provider 一条都没报过缓存字段时必须
显式说"不可观测"，否则 0 会被读成"缓存一次都没命中"，两者结论完全相反）是本系统的模范做法，
应推广到所有新指标。

### 6.2 缺的三格

```ts
interface ContextAccount {
  /** ACON 口径：全过程**各步中遇到的最大**投影长度。比 total tokens 更能反映窗口压力。现在没有。 */
  readonly peakTokens: number | null
  readonly windowLimit: number | null // 治理窗口 min(模型窗口, cap 200K)
  /** **逐 epoch 序列**，不是均值。现在只落了 avgEpochSavingPercent，画不出衰减曲线。 */
  readonly epochs: readonly EpochRecord[]
}

interface EpochRecord {
  readonly index: number
  readonly atTurn: number
  readonly beforeTokens: number
  readonly afterTokens: number
  readonly trigger: 'watermark' | 'model-requested' | 'manual'
  readonly distillCostTokens: number | null
  /** epoch 后**首个请求**的 cacheRead 相对 epoch 前的跌幅（token）。现在没记。 */
  readonly cacheReadDropNextRequest: number | null
}

interface UsageAccount {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number // ← 必须分开
  readonly reasoning: number
}
```

### 6.3 四张图（这就是 v2 §六⑤ 欠账的规格）

| 图                         | 口径                                                                                                                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **成本-完成 Pareto**       | x = 峰值 token（或每正确单位成本），y = 旅程完成度；每条臂一条线。**报告首屏**。这样"某臂更省"就从一句话变成"在 X 预算以下 A 占优，超过 X 才被 B 反超" |
| **压缩账（本文的核心图）** | x = 第 i 次 epoch，双 y：柱=名义收益 / 柱=**净收益** / 线=epoch 间隔                                                                                   |
| **约束存活**               | x = 累计 epoch 数，y1 = 针保持率（已有 `needleRetentionPercent` / `needleByDepth`），y2 = fault 率                                                     |
| **失败形态臂间差**         | 两条失败向量逐类作差（配对差，§5.3）                                                                                                                   |

### 6.4 一条待验证的原创口径（明确标为假说）

现有 handoff 阈值（`lastCompactionAfterPercent` 单调信号、阈值 70→35）是**实测拍出来的两簇经验值**。
有了逐 epoch 序列后可以给它一个**有原理的替代判据**：

```
名义收益   yield_i    = (before_i − after_i) / before_i
缓存惩罚   penalty_i  = epoch 后首个请求的 cacheRead 跌幅
净收益     netYield_i = (before_i − after_i) − penalty_i − distillCost_i
```

**净收益转负的那个 i = 该转交而不是再压的临界点。**

依据有二：ACON 实测**history 压缩在总 API 成本上几乎从不划算，因为 KV-cache 开销**；
Complexity Trap 实测**摘要会把轨迹拉长约 15%**（"该停了"的信号被摘平），摘要调用本身有时占单实例
总成本 7% 以上。

**这是假说不是结论**：必须先跑出四臂数据、确认 `netYield` 真的单调转负且转负点与实测两簇吻合，
才能拿它替换现有阈值。**不许在没有数据之前先改产品**。

### 6.5 一条纪律

**论文实验不进 friction 门**。`governance` 现在就不在 `FullSet` 里（它是测量仪不是门，因变量没有及格线），
这条保持。四臂矩阵按需单跑。

---

## 7. 生态认证（问题 ⑦）

### 7.1 抄谁

抄 **inspect_evals 的注册表模式**，不抄证书体系。AISI 自己走了一圈，结论是"收代码"不可持续，
改成：第三方**在自己的 repo 里实现** → 提一个注册 issue（arXiv URL / 指向任务函数的 GitHub blob URL，
**必须钉到 40 位 commit SHA** / maintainers）→ 机器人自动校验 schema 合规、repo 可达与 SHA 有效、
命名不冲突、**任务真的跑得起来**，外加安全审查（无挖矿、无凭据外泄、无不安全沙箱）。

认证判据抄 **MCP conformance 的基线三态**（§5.2 ③）——它同时是我们自己的回归门，一套机制两处用。

**明确不抄**：ACF / AIUC-1 / "NIST AI Agent Test Suite" 这类自称标准体。来源是疑似 SEO 站点、无一级来源
交叉验证，且关注点是"agent 对外承诺的合规与身份"，与"mod 在 VelarOS 里能不能正常工作"是两回事。

### 7.2 这一版只留三条接缝

1. **`Journey` 是可序列化数据 + 一个入口函数**（不是必须继承的基类）。外部包能提供旅程。
2. **`LabDriver` 是公开接口**。外部执行体能接进来。
3. **归档形状是公开协议**（`/protocol` 分区，零依赖）。外部能消费我们的归档，也能产出我们能读的归档。

三条都是**类型层的承诺**，零运行时成本。

### 7.3 一条现在就要守的纪律：`journeyVersion` bump 门

**改动可能影响结果、或改了旅程接口，就必须 bump `Journey.version`。** 做成机械门（arch-guard 或
Platform 自持 check）：旅程文件的内容 hash 变了但 version 没变 → 红。

**为什么现在就要**：不是为了不存在的 mod 作者，是为了我们自己。52 份历史归档 + `history.jsonl` 的趋势账
现在就在按电池名对齐，电池改了内容而账本无从察觉 = 历史账静默对不上。零成本、当下就有收益。

### 7.4 明确推迟（写下来防止有人现在就开工）

注册表本体 / 机器人 / 签名与信任链 / 公开榜单 / 外部旅程的沙箱隔离 / 外部作者的安全审查流程 /
CTRF 与 OTel GenAI 导出器。

**理由**：现在零外部 mod 作者。先建注册表 = 给不存在的用户造设施，而这套设施的形状**必须由第一个真实
外部作者的需求来定**，猜出来的一定是错的。

---

## 8. 分期（问题 ⑧）

> **产品负责人裁决（2026-08-01）**：**重做，不搬家**；做完**删掉 `tools/agent-lab/` 整个目录**。
> 本节已按此重写；初稿的「纯搬家 P0」作废，其论证保留在 §8.0 只为说明代价从哪里来。

### 8.0 代价在哪里（重做相对搬家失去了什么）

搬家方案的全部安全感来自一件事：**等价性回放是现成的正确性证明**（`selfcheck` 对 246 个真实会话
目录 + 53 份内核归档，与重构前实现**逐字节同结论**）。重做不继承这个证明。

**但它可以被重建，而且成本接近零** —— 只要**先重做、后删除**：既有实现在被删之前仍然在磁盘上，
可以当**对照基准**跑。这正是「后面直接删除」这条指令的工程价值所在，见 §8.1 的验收线。

**唯一不可重建的一格**：如果新实现**故意**改了某条判据，那条判据在 52 份历史归档上的结论会变，
历史趋势在那一维上断档。**这是可接受的，但必须显式**——见验收线第 3 条。

### P0 —— 在包里重新实现（第一版）

**做什么**

1. 立 `@velaros-ai/agent-lab` 包（四分区 + package.json + 三道 host 门 + 中文 README，走 Platform intake）。
2. 按 §2 的抽象**重新实现**：`Journey / Leg / Trial / Job / Budget / LabDriver / SettleOutcome /
Finding / DetectorCapabilities`。**不是把 .mjs 翻译成 .ts**——旧实现是脚本堆，形态本来就是要换掉的。
3. 探测器、判词、报告渲染、归档读写、看门狗差分，全部**重写**为包内 TS。
   旧代码是**参考与对照基准**，不是搬迁源。
4. `HooksDriver` 作为第一个 `LabDriver` 实现：HTTP 驱动本身与 host 无关，
   **只有 endpoint 发现（`$TMPDIR/velaros-hooks-endpoint.json`）与 Electron userData 布局是 host 知识**，
   收进一格明确的适配器，别让它渗进核心。
5. 电池按 §2 的 `Journey` 重建。**这是本批工作量最大的一块（现有 16 块约 1.9 万行命令式脚本）**，
   也是最该趁重做一次做对的一块——旧电池把会话 id、空间轴、工程路径写死在各自文件里，
   没有「按 (空间, 执行体) 建会话」的共享接缝，而那正是 P2 对比矩阵的前置。
6. `selfcheck` 重建，并**升级成跨实现对照**（见验收线）。

**验收线（四条，全硬）**

1. **跨实现对照**：新实现吃**本机全量语料**（246 会话目录 / 53 份内核归档 / 52 份 run 归档），
   与**尚未删除的旧实现**逐份比对结论。
2. **差异必须是清单，不是余数**：每一处不一致都要在 PR 里逐条列出并给判决
   （「旧的错、新的对」/「故意改判据」/「新的错，要修」）。**没有「大致一致」这个结论。**
3. **故意改掉的判据要单独登记**：写进包内 `CHANGELOG` 与本文档，说明历史趋势在哪一维断档。
4. **一次真机 `friction` 跑完**，新旧两套实现对同一批归档给出的判词可比；
   不可比的地方按第 2 条处理。

**然后才删**：四条验收线全过 → **删除 `tools/agent-lab/` 整个目录**（含 16 块电池与全部脚本）。
Desktop 侧只保留一个薄入口（`bun run` 脚本转调包 CLI + 传 host 适配器配置）。
`runs/` 下的历史归档语料**留在本机、不进包、不提交**，它们是对照与趋势的原料。

**不做什么**：不加新指标、不做对比矩阵、不做论文图表（那些是 P2 / P3）。
**重做 ≠ 顺手加功能**——把范围撑大会让验收线第 1 条失去意义。

**§3.3 那个已知 bug（`toolCallId` 未去重，16 倍虚高）**：重做时**直接做对**，
并在验收线第 3 条里登记为「故意改判据」——这是重做相对搬家的一处净收益。

### P1 —— 接缝与账（第二版）

`LabDriver` 接口落地 + `HooksDriver` 实现（`client.mjs` 改造，电池换调用）；`Budget` 五类上限 +
"超预算"独立失败类；`DropsManifest` + attrition 分类；基线三态；`journeyVersion` bump 门；
`Finding.references` 补上。

此时电池仍是命令式脚本，只是把 `client.mjs` 的调用换成 driver。

### P2 —— 多执行体与对比矩阵（接管 v2 §六④）

engine driver 的**能力核实**（§4.3）→ `DriverCapabilities` 声明 → engine driver 实现 →
三切片 + 配对差 + 聚类 SE（cluster=Trial）→ 对比矩阵与并排视图。

### P3 —— 论文数据（接管 v2 §六⑤）

`peakTokens` + 逐 epoch 序列 + cache 四分账 → 四张图 → `netYield` 假说验证。

### P4 —— 结构升级（不紧急）

声明式 `Journey` / `Leg`（新电池强制，旧电池不改）；checkpoint 部分分（`0.5·加权进度 + 0.5·完全完成`）；
扁平 NDJSON 长表 + 跨 run 索引页；Job 调度上移；修 §3.3 的 bug（前置：真机 friction）。

### P5 —— 认证（不排期）

见 §7.4。

---

## 9. 否决清单（问题 ⑨）

> **这一节和采纳清单一样重要。** 下面每条都是调研里看到、且看起来很有道理的做法——写下否决理由，
> 是为了防止下一个人（包括未来的我）把它们又搬回来。

| #   | 否决什么                                                                                       | 为什么                                                                                                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **每任务一个 Docker 容器 / 每次重建初态**（Harbor / Cybench / MLE-bench / SkillsBench 的地基） | 被测体不同。他们测"模型+脚手架在干净沙箱里的能力"；我们测"一个长时间运行的宿主"。我们最贵的那类 bug（会话锁死、陈旧 chunk、压缩后漂移、并发丢答案）**只在长跑实例上出现**，重建初态恰好把它们抹掉。替代物 = OSWorld 的**分层声明式初态**（config / post-config），我们的对等物是 `JourneySetup.hygiene` + `clean.mjs` 升格成前置条件 |
| 2   | **LLM-as-judge 进回归门**                                                                      | 破「同一份磁盘产物 → 同一份结论」铁律，门会变成掷骰子。业界给 judge 的准入线是 κ≥0.8 且需人类双标注校准集（数百例），我们没有这个预算。**judge 只允许进报告的失败分型，且必须像 τ²-bench 那样自标 experimental、不进默认判据集**                                                                                                     |
| 3   | **pass@k**（"多试一次算过"）                                                                   | 有状态真机、真实副作用落磁盘。重跑不是"再抽一个候选答案"，是"再改一次用户的磁盘"。运维上真正关心的是单次成功率                                                                                                                                                                                                                       |
| 4   | **全量 pass^k / K 倍重复采样**                                                                 | friction 一轮 45 分钟，K=5 = 4 小时。只对**致命形态**与**临界区旅程**做自适应重复（§5.3）                                                                                                                                                                                                                                            |
| 5   | **劫持模型请求做统一计费**（Inspect `sandbox_agent_bridge` 那套）                              | BYOK + 跨执行体对比。劫持会把 codex 变成"用 codex 壳跑你的模型"，对比当场失去意义                                                                                                                                                                                                                                                    |
| 6   | **现在对齐 OTel GenAI 语义约定**                                                               | 截至 2026-07 该约定连一个 Stable 属性都没有、名字还会变；且我们最有价值的信息（工具副作用落盘、空间轴、确认卡、epoch 事件）在它里面**没有归属**，硬套只会丢信息。做**只出不进的导出器**（P5），不做内核对齐                                                                                                                          |
| 7   | **Gym / OpenEnv / CUBE 的 `step()/reset()` 接口**                                              | 被测体是有持久化用户数据的单实例桌面应用，不可 `reset()`。强行套只会造一层假抽象。且 OpenEnv 官方自标 experimental、CUBE 是立场论文                                                                                                                                                                                                  |
| 8   | **ACF / AIUC-1 / "NIST Agent Test Suite" 认证标准**                                            | 来源是疑似 SEO 站点、无一级来源交叉验证；且关注点是对外合规与身份，不是"mod 在 VelarOS 里能不能工作"。替代物 = SkillsBench 式对照实验（`无 mod / 有 mod` 两条件 + 归一化增益），那才是"这个 mod 值不值得装"的量化答案                                                                                                                |
| 9   | **字符串判据**（exact_match / must_include / url_match）                                       | 我们的判据对象是"一段连续旅程里工具副作用是否真的落到磁盘"，不是"最后一句话说了什么"。业界已知事故：τ-bench 空回复过关高估 38%、"列举所有答案"再赚 40%、WebArena 的 judge 接受空回复——全是"字符串判据 + 长程任务"的固有病                                                                                                            |
| 10  | **Parquet + DuckDB 结果层**                                                                    | 给一条 TS/`.mjs` 工具链引重依赖。结构上该抄的是"结果层与转录层分离、结果层可查询"，JS 侧等价物 = 扁平 NDJSON 长表（P4）                                                                                                                                                                                                              |
| 11  | **pass-rate 阈值门**（promptfoo 式"通过率低于 95% 就红"）                                      | 对噪声敏感、对进步不宽容的反面教材。用基线三态（§5.2 ③）                                                                                                                                                                                                                                                                             |
| 12  | **把 16 块电池改写成声明式 / 拆成散装单测**                                                    | 形态铁律（用户 2026-07-17 裁定，scenarios 层已退役）+ 第一版不许让跑分停摆。声明式只对**新**电池强制（P4）                                                                                                                                                                                                                           |
| 13  | **迁移 52 份历史归档到新形状**                                                                 | 历史档不修实——那是当时的事实。`runReportView` 继续兼容三形状，v3 只加不改                                                                                                                                                                                                                                                            |
| 14  | **新建第二套上下文治理账本**                                                                   | 单源判决。数据源永远是 residency 迁移账本，lab 只做投影与渲染                                                                                                                                                                                                                                                                        |
| 15  | **把 lab 做成 `kernel/serve` 的常驻端点**                                                      | 它不是运行时能力，不常驻、不监听端口。将来要暴露端点是 `serve-host` 侧 adapter 的事                                                                                                                                                                                                                                                  |
| 16  | **功效分析定 n / 凑几百条旅程**                                                                | 旅程数由"产品有几个空间、几条真实路径"决定，不是可自由采样的题库。公式只当**否决器**用（n 不够时报告必须声明"不足以判定"），不当规划器                                                                                                                                                                                               |
| 17  | **包名 `bench` / `eval` / `harness`**                                                          | 子串误伤 / 同名异义，见 §1.1                                                                                                                                                                                                                                                                                                         |
| 18  | **搬迁批里"顺手改进"探测器判据**                                                               | selfcheck 是**等价性**回放，改判据 = 毁掉唯一的正确性证明。改判据必须单独立批、单独验收                                                                                                                                                                                                                                              |
| 19  | **把"没数据"渲染成 0 / 判成"没问题"**                                                          | 本系统最容易犯、代价最大的错。既有判决（`data-value="null"` ⇔ 显示 `—`，缺面必须有"没有这项数据"块）扩到全部新指标，engine driver 的 `unobserved` 声明是同一条原则                                                                                                                                                                   |
| 20  | **把 `unclassified` 失败悄悄归进最近的一类**                                                   | 未分类比例是"闭集该扩了"的信号。归并掉等于把信号删了                                                                                                                                                                                                                                                                                 |

---

## 10. 产品负责人的裁决（2026-08-01，已拍板）

1. **包名 `@velaros-ai/agent-lab`** —— 采纳。
2. **第一版范围 = 重做，不是搬家。**产品负责人原话：

   > 直接重新就行，后面直接删除 tool 下面的 lib

   **推翻本文初稿的 P0「纯搬家」判决。**新形态见 §8：在包里按本文 §2 的抽象**重新实现**，
   完成并验收后**删除 `tools/agent-lab/` 整个目录**。既有实现在删除之前保留，只作**对照基准**用。

3. **`netYield` 假说**（§6.4）——先出数据再谈改产品，不在数据之前动 handoff 阈值。维持原判断。

---

## 附：与既有文档的关系

- [agent-lab-harness-v2.md](./agent-lab-harness-v2.md)：v2 训练场判决与落地记录。**§六 的 ④⑤ 由本文接管**
  （分别落在 P2 / P3），§一~§五的现状与动机仍以那份为准。
- [context-governance-v2-design.md](./context-governance-v2-design.md)：治理数据的**唯一上游**。
  本文 §6 只定投影与图表口径，不定账本形状。
- [kernel-contract.md](./kernel-contract.md)：§12 九条法（本包的立包依据）、§15 五层与仓库终局、
  §17 外部执行体（engine driver 的判决面，含安全铁律）。
- [ecosystem-repo-topology.md](./ecosystem-repo-topology.md)：Platform 单版本火车的发布纪律——
  本包不单独发版，随火车走。
- [package-extraction-map.md](./package-extraction-map.md)：§3 归属判据与 §4 intake 门。
- [Agent Lab 产品接线](./agent-lab.md)：重做完成后的用法与开关权威。
