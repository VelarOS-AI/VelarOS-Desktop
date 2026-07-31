# Agent Lab 训练场 v2：从被动归档到主动实验台

> **地位声明**：本文是 `tools/agent-lab/` 的形态判决——它当前是「跑完再归档、人去翻」的被动记录器，
> v2 要把它变成**主动实验台**：跑的过程里就掐断打转、跑完直接出一页可视化结论、多次运行之间能自动
> 对比与回归。服务三个真实需求：① 迭代找 bug（提难度提广度）；② codex/claude 与内部 agent 的
> 能力差对比（内部走 DeepSeek V4，能力差是已知前提，要量化而非猜）；③ 上下文治理的论文数据。
>
> 判据尺子仍是 [code-standard.md](./code-standard.md)；形态铁律（只写「同一会话持续推进一个任务」的
> 连续旅程电池，不写散装单测）不变，见 [CLAUDE.md](../CLAUDE.md)。

## 一、现状盘点（2026-08-01 核对磁盘）

已有的东西比想象的多，v2 是**补接线**而不是重写：

| 件 | 现状 |
| --- | --- |
| `run.mjs` / `suites.mjs` | 套件与电池调度 |
| `client.mjs` | 经 velar-hooks 驱动真机的客户端 |
| `analyze.mjs` | **纯函数**信号抽取（`toolsUsed` / `finalText` …）——「同一份磁盘产物→同一份结论」 |
| `inspect.mjs` | **20 个探测器**：`stuck-streaming-block` `stuck-running-tool` `orphan-tool-call` `placeholder-leak` `protocol-leak` `empty-final-answer` `awaiting-dangling` `context-estimate-sanity` `finish-truncation` `finish-unknown` `manifest-unreadable` `dangling-registry-member` `orphan-session-dir` `tool-failure` `tool-retry-loop` `toolmap-read-loop` `turn-tool-density` … |
| `scoreboard.mjs` | 追加 `scoreboard/history.jsonl`，逐轮记 `passedRounds/totalRounds`、`toolCalls`、`toolFailures`、`problemsByDetector`、`totalTokens`、`costUsd`、**`ctxPercent`** |
| `runs/<name>-<ts>/` | `progress.json` + `report.json` |

**三处真缺口**（v2 要补的就是这三处，其余不动）：

1. **探测器只在跑完后才看**。`toolmap-read-loop` 早就能识别「反复搜同一个工具无进展」，
   但它是事后分析——真机 e2e 里模型在 game 空间连搜 8 次 `tool_map` 绕了 59 秒，
   没有任何东西掐断它。**探测能力有，掐断权没有。**
2. **`report.json` 是纯数组**（键 `0..5` = 逐轮），没有 run 级元数据（哪条电池、哪个引擎/模型、
   哪个空间、代码 SHA、配置快照）。没有这层，横向对比与回归都无从下手。
3. **没有渲染层**。结论只能靠人读 JSON 或看 stdout。

## 二、v2 三件事

### 1. 实时探测 + 自动掐断（最高价值，也是最小改动）

把 `inspect.mjs` 的探测器从「事后一次性扫归档」抽成**可增量喂的形态**：同一批纯函数，
既能吃完整归档（现有用法不变），也能吃「到目前为止的转录 + 运行态快照」。

跑的过程里每 N 秒喂一次（复用 `velar-hooks stream` 的事件与 `runtime` 快照），命中即按等级处置：

| 探测器等级 | 处置 |
| --- | --- |
| `fail` 类（`stuck-running-tool` / `placeholder-leak` / `tool-failure` …） | 立即 `abort` 本轮，记 `abortedBy: <detector>` |
| **打转类**（`tool-retry-loop` / `toolmap-read-loop` / `turn-tool-density`）超阈值 | 立即 `abort`，这是本条的主要动机 |
| `warn` / `info` | 只记账，不打断 |

**为什么这条排第一**：一次打转浪费的是墙钟、额度和机器温度三样，而它恰恰是最容易机械识别的
失败形态（同一工具同参数重复、tool_map 反复读同一页）。让实验台自己掐断，等于把
「人盯着」这条不可扩展的环节去掉——**没有它，提难度提广度只会等比例地放大浪费**。

留一个 `--no-abort` 开关：诊断「为什么会打转」时需要看完整打转过程。

### 2. Run manifest：可对比的最小元数据

`report.json` 改成 `{ manifest, rounds: [...] }`，manifest 至少含：

```
battery, suiteId, startedAt, finishedAt, exitReason
engine:    { kind: 'velar' | 'codex' | 'claude-code', model, reasoningOrThinking }
space:     'system' | 'project' | 'browser' | 'game' | 'engine'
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
空间轴：  system | project | browser | game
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

1. 探测器抽成可增量喂 + 实时掐断（`inspect.mjs` 拆纯函数 + `client.mjs` 接线）
2. `report.json` 加 manifest（含两个 SHA）
3. `report.mjs` 单页渲染 + 规则化判词
4. `--matrix` 对比运行与并排视图
5. 压缩账投影与论文口径图表

前两步是后面全部的地基，且不依赖任何真机结论，可先做。
