# Agent Lab：真实长任务评测

Agent Lab 的上线前模型评测只运行独立、目标驱动的真实长任务。旧的窄粒度覆盖题保留在零模型代码检查中，
不再进入模型题库、随机抽样或上线质量结论。

Platform 的 `@velaros-ai/agent-lab` 提供 runner、归档、检测器和报告协议；Desktop 的
`src/devtools/agent-lab/` 提供真实场景、隔离工作区、运行中用户变化、确定性验收、外部观察面和模型接线。

## 上线前随机抽样

每次运行都必须显式指定厂商和模型。缺少参数或模型不可用时直接失败。

```bash
# 只看本次会抽到什么，不调用模型
bun run agent-lab sample \
  --provider <provider> --model <model> \
  --count 3 --seed 20260824 --plan

# 串行执行三个独立场景，并公布外部观察状态文件
bun run agent-lab sample \
  --provider <provider> --model <model> \
  --count 3 --seed 20260824 \
  --output artifacts/agent-lab/preflight \
  --active artifacts/agent-lab/preflight/active-run.json

# 复现指定场景
bun run agent-lab sample \
  --provider <provider> --model <model> \
  --ids scenario-project-snake-game,scenario-browser-support-triage
```

默认抽取三个任务，并保证 Project、System、Browser 各一个。抽样使用记录在报告里的种子；相同题库和种子
得到相同任务顺序。`--ids` 只用于问题复现。任务默认串行，避免并发资源竞争污染耗时和工具稳定性数据。

## 外部监督与逐轮观察

监督者不运行在被测 Agent 内部，也不增加第二个模型。测试命令把当前任务、会话、工作区、进度和进程号写入
`active-run.json`；外部观察命令通过 hooks 持续抓取完整调试面。

```bash
# 在另一个终端持续观察整批任务；任务切换时自动跟随新会话
bun run agent-lab observe \
  --active artifacts/agent-lab/preflight/active-run.json \
  --follow \
  --warn-after-ms 120000 \
  --output artifacts/agent-lab/preflight/external-observation

# 只抓取某个会话当前状态
bun run agent-lab observe --session <session-id> --output <directory>

# 外部监督者确认需要终止时执行；reason 会进入 hook 事件账
bun run agent-lab abort \
  --active artifacts/agent-lab/preflight/active-run.json \
  --reason "持续重复同一失败调用，停止保留现场"
```

观察目录包含：

- `latest-status.json`：运行、排队、待输入、待确认和上下文占用；
- `latest-transcript.json`：可见对话、工具调用和工具结果；
- `latest-debug.json`：完整 turn、上下文、提示段、允许工具、用量和 residency 账；
- `turns/*.json`：每个 turn 的不可覆盖修订快照；上下文或决策链变化时以 revision 后缀追加保留；
- `analysis.json`：工具/模型错误、真实上下文迁移、无进展时长、监督建议和 finish reason 汇总；
- `timeline.ndjson`：跨任务、按发生顺序追加的逐轮证据。
- `active-run.json` / `active-timeline.ndjson`：任务、会话和工作区切换历史，便于事后定位临时工作区。

观察汇总同时读取 Desktop 的执行旁账，因此前一轮的工具错误、模型流停滞或中断不会被后续恢复轮覆盖；
`peakContextPercent` 保留整个任务的上下文峰值。
`supervisorRecommendation` 只给外部监督者返回 `continue`、`inspect` 或 `consider-abort`；它不会自动
终止任务。连续一个 `--warn-after-ms` 没有工具、模型、轮次或上下文进展时建议检查，连续两个窗口时建议考虑终止。

被测进程自身只输出紧凑心跳，包括工具数、工具错误、上下文百分比、压缩 epoch 和运行中用户事件；完整内容只
写本地观察目录，避免终端输出淹没监督者。

## 场景题库

首批题库共 12 个任务，Project、System、Browser 各四个：

- Project：贪吃蛇游戏、离线任务看板、支出分析仪表盘、事故状态台；
- System：夜间运营交付包、发票整理、发布准备、会议准备；
- Browser：客服分诊、多区域发布配置、内容目录审核、采购评估。

每个场景必须满足：

- 独立会话和独立工作区，不继承其他题目的文件或上下文；
- 以最终目标和约束描述任务，不规定逐步工具路径；
- 至少四类交付或质量维度，并由最终文件、命令、JSON、浏览器状态等外部真值验收；
- 使用 Goal 或 Plan 执行模式；
- 至少一次运行中用户变化，例如追加需求、改变优先级或修正业务规则；
- 首次自然完成后固定追加一次完整交付复核，要求实际打开产物、修复遗漏并重新验证；
- 目标时长为 20–60 分钟，单题墙钟预算为 90 分钟。目标时长只描述复杂度，不要求 Agent 故意拖延。

运行中用户变化优先通过 `provide_guidance` 注入正在工作的 Agent；如果 Agent 在触发条件前到达自然检查点，
则作为同一持久会话的后续用户消息送达。事件投递记录在工作区的
`.agent-lab-scenario-events.json`，最终验收覆盖追加后的要求。

`scenario-system-meeting-pack` 同时是多阶段 `context-pressure` marathon：它会连续追加管理层摘要、
行动依赖、证据列、冲突矩阵和交付复核，专门用于观察长会话保持与上下文治理。普通任务是否真的触及压力不能
靠耗时猜测；报告把它明确标为 `not-exercised`、`pressure-without-compaction`、
`compaction-observed` 或 `unknown`。

## 报告与判断

每题仍生成标准 `report.html` 和 run archive；整批另生成：

- `scenario-diagnostics.json`：机器可读长任务诊断；
- `scenario-report.html`：结果、质量、耗时、工具错误、上下文压缩、抖动和用户变化摘要；
- 每题 `scenario-diagnostics.json`：单题完整诊断。

外部监督结束后可把完整旁账和观察目录合并成独立复核报告。它保留原始判决，也可以用当前修订后的公平契约
做事后校准，不会悄悄改写原始结果：

```bash
bun run agent-lab analyze-sample \
  --input artifacts/agent-lab/preflight \
  --observations artifacts/agent-lab/preflight/external-observation
```

输出为 `supervisor-analysis.json` 和 `supervisor-report.html`。每个新场景还会写
`scenario-run.json`，固定记录被测模型、会话和隔离工作区。

报告不把所有内容压成一个总分，分别观察：

- 最终结果：外部验收、质量分、原始及追加要求是否完成；
- 时间：总耗时和每题耗时；
- 工具健康：调用数、错误数、错误率、同参失败后的恢复、重复调用和 P95 延迟；
- 上下文：峰值、窗口、压缩次数、节省 token、未达到压缩目标的次数；
- 模型链路：原生运行数、模型请求数、流停滞、流中断及对应错误码；
- 抖动：重复调用、同一读取反复发生、工具 A/B 往返；
- 用户变化：预期与实际投递数、投递方式和时间；
- 问题：runner 检测到的工具失败、循环、超时、上下文治理和验证失败。

工具调用数和执行时间是观测指标，不是通过门槛；高效完成不会被惩罚。最终目标、确定性验收和边界安全才是
通过条件。

## 其他入口

```bash
# 零模型调用：审计已经完成的真实用户任务
bun run agent-lab audit --session <session-id> [--run <run-id>]

# 显式复跑一个外部案例文件
bun run agent-lab replay --case <case.json> --provider <provider> --model <model>

# 运行题库中的一个大型场景
bun run agent-lab run --task scenario-project-snake-game \
  --provider <provider> --model <model>

# 只诊断 hooks/driver/存储链，不计入产品能力分
bun run agent-lab probe --provider <provider> --model <model>

# 定向运行多阶段真实 marathon，观察上下文压力和压缩
bun run agent-lab certify --level marathon --provider <provider> --model <model>

# 零模型契约门
bun run check:agent-lab

# 测试会话清理：先预览；apply 前必须停止 app
bun run agent-lab clean
bun run agent-lab clean --apply
```

`campaign`、`coverage`、`mistake` 和 `certify` 继续用于历史证据和定向问题管理，但不再是默认上线评测入口，
也只能从大型场景题库选择模型任务。

## 维护边界

- `DesktopRealTaskCatalog` 只能导出大型场景；窄题只能留在 `DesktopLegacyMicroTaskCatalog` 和零模型检查里。
- `scripts/agent-lab/check.mjs` 验证 12 题规模、4/4/4 分层、独立工作区、Goal/Plan、用户变化、随机可复现和
  显式模型选择，整个检查不调用模型。
- 场景验收检查最终状态，不把某个工具名或实现步骤当唯一答案。
- 文件路径和必需 JSON 字段属于公开交付契约；自然语言字段按语义事实验收，不要求模型猜内部固定短语。
- 公网不稳定内容不作为默认夹具；Browser 场景使用本地可复现站点。
- 外部观察工具只读取本机测试会话并写本地制品。是否记录问题或终止任务由外部监督者决定。
