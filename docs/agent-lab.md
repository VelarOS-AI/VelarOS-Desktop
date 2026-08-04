# Agent Lab：真实任务评测

Agent Lab 不再把预写的产品旅程当默认回归门。产品能力评测来自用户、计划任务和 hook 已经在
VelarOS Desktop 中执行的真实任务；评测本身不调用模型，只读取会话、执行 span、产物、确定性验收和
用户反馈。只有值得长期复现的问题，才由人补齐验收契约并固化为单任务案例。

Platform 的 `@velaros-ai/agent-lab` 拥有版本化记录、确定性审计、案例协议、本地报告和 runner；
Desktop 的 `dev/agent-lab/` 负责读取真实存储、执行产品验收、隔离快照和 hooks 驱动。

## 日常入口

```bash
# 零模型调用：审计一次已经完成的真实任务；缺省不写入 prompt/answer
bun run agent-lab audit --session <session-id> [--run <run-id>]

# 用任务自己的真实验收条件判定结果
bun run agent-lab audit --session <session-id> --acceptance acceptance.json

# 用户确认是独立证据；写完后再 audit 同一 run
bun run agent-lab feedback --session <session-id> --run <run-id> \
  --verdict accepted --detail "结果符合预期"

# 把有价值的问题固化成单案例；reference 必须明确，不能猜当前工作区状态
bun run agent-lab promote --record <record.json> --acceptance acceptance.json \
  --case-id <case-id> --source-path <repo-or-snapshot> --reference <commit-or-snapshot-id>

# 只有显式命令才会再次调用模型；默认一次、串行，不自动重复
bun run agent-lab replay --case dev/agent-lab/cases/<case-id>.json --executor velar-internal

# 只诊断 hooks/driver/存储链，不能当产品能力分数
bun run agent-lab probe --plan
bun run agent-lab probe --executor velar-internal

bun run scripts:run check:agent-lab
bun run agent-lab clean            # 只读预览
bun run agent-lab clean --apply    # app 停止后清理测试会话
```

## 一条记录怎样判

`record.json` 是事实，`assessment.json` 是可重算结论，`report.html` 是不包含 prompt、回答和绝对
路径的本地摘要。三个维度不能混成总分：

- `outcome`：只由命令、文件、JSON、浏览器状态、运行态或用户确认等独立验收决定；没有验收就是
  `unknown`，不能因为 Agent 说“完成了”而通过。
- `health`：由真实 span 判断工具错误、顺序重试、并行冗余、错误终态、未验收副作用和观测缺口；
  结果正确但过程异常是 `verified-pass-with-issues`。
- `promotionRecommended`：任务失败、执行崩坏、顺序重试或用户拒绝时建议固化；它只是建议，不会
  自动把隐私内容或真实目录写进仓库。

验收文件是数组，或 `{ "acceptance": [...] }`。常用契约：

```json
{
  "acceptance": [
    {
      "id": "checks",
      "kind": "command",
      "description": "仓库已有检查通过",
      "parameters": { "argv": ["bun", "run", "typecheck"], "timeoutMs": 120000 },
      "gate": true
    },
    {
      "id": "result-file",
      "kind": "file",
      "description": "目标文件包含稳定标记",
      "parameters": { "path": "result.md", "contains": "EXPECTED" },
      "gate": true
    }
  ]
}
```

命令以 argv 直启，`shell=false`；文件路径不得逃出任务工作区。`browser-state` 等当前宿主没有可靠
读取面的契约返回 `unknown`，禁止降级成关键词猜测。

## 捕获与隐私

生产执行统一追加到 `.data/storage/chat/execution-spans/<session>.jsonl`。内置 Agent 与 Codex /
Claude Code 外部引擎都写 `run → turn → tool`，内置模型另有真实 provider/model/token/cost span；
`rootInputId` 关联触发本轮的用户消息。外部引擎未上报模型用量时明确记观测缺口，不估算。

审计默认 `local-only`，保留工作区定位供本机验收，但不把 prompt/answer 放进记录。只有排障确实需要时
才显式加 `--include-content`；固化案例必须人工审阅 prompt、验收与快照引用。报告从不嵌入 prompt、
回答、绝对路径或产物正文。

## 为什么废除旧电池

旧 `quick` / `friction` / `full` 等套件把固定提示词、脆弱网页和“调用过某工具”当产品能力代理，
持续消耗模型额度，却很少覆盖真实任务分布。现行方法吸收公开评测中更可靠的部分：

- [WebArena-Verified](https://github.com/ServiceNow/webarena-verified) 的确定性验证与减少脆弱判据；
- [Terminal-Bench 2](https://github.com/harbor-framework/terminal-bench-2) 的真实环境任务与可复现验收；
- [OSWorld V2](https://github.com/xlang-ai/OSWorld-V2) 的真实计算机交互覆盖；
- [tau-bench](https://github.com/sierra-research/tau2-bench) 的状态化多轮任务；
- [BrowseComp](https://openai.com/index/browsecomp/) 的高难度检索思路。

这些来源只提供设计原则，不直接复制题目。VelarOS 的题来自自身真实任务，避免公开题污染、域偏差和
重复烧额度。公开基准需要时作为一次性外部对照，不进入默认门。

## 维护边界

- `bun run check:agent-lab` 只验证 schema、CLI、verifier、隔离夹具和单个驱动探针定义，零模型调用。
- `Catalog.ts` 只允许保留 `desktop-driver-probe`；不要重新建立按产品功能枚举的固定电池。
- 新问题先审计现有任务；能从现有证据定位就不重跑。确需复现时，一次只跑一个案例、一个执行体；
  对比执行体必须由人明确要求。
- 工具或系统错误优先修复 owning seam，再用一个不同的新真实任务验证；不要原样重复失败任务。
