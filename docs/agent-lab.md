# Agent Lab：真实任务评测

Agent Lab 不再把预写的产品旅程当默认回归门。产品能力评测来自用户、计划任务和 hook 已经在
VelarOS Desktop 中执行的真实任务；评测本身不调用模型，只读取会话、执行 span、产物、确定性验收和
用户反馈。只有值得长期复现的问题，才由人补齐验收契约并固化为单任务案例。

Platform 的 `@velaros-ai/agent-lab` 拥有版本化记录、确定性审计、案例协议、本地报告和 runner；
Desktop 的 `src/devtools/agent-lab/` 负责读取真实存储、执行产品验收、隔离快照和 hooks 驱动；
`scripts/agent-lab/check.mjs` 只保留零模型契约门入口。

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

# 只有显式命令才会再次调用模型；单题入口默认一次、串行
bun run agent-lab replay --case artifacts/agent-lab/cases/<case-id>.json \
  --executor velar-internal --provider airjelly --model lite

# 所有真实调用都必须锁定厂商/模型；不可用时直接失败，不回退到聊天默认模型
bun run agent-lab run --task project-001-update-service-timeout \
  --executor velar-internal --provider airjelly --model lite

# 从 100 题覆盖库中按信息增益选择最小下一批；先看计划，不调用模型
bun run agent-lab campaign --surface system --limit 12 \
  --provider airjelly --model lite --plan

# 真机运行默认遇到第一个失败就停，并写入持久错题本
bun run agent-lab campaign --surface system --limit 12 --failure-budget 1 \
  --provider airjelly --model lite

# 根因确认后登记；fixed 必须给出修复引用和至少两道独立证明题
bun run agent-lab mistake --notebook <mistakes.json> --key <failure-key> \
  --state diagnosed --class tool-contract --root-cause "canonical 与 provider 名称混在同一层"
bun run agent-lab mistake --notebook <mistakes.json> --key <failure-key> \
  --state fixed --fix-reference "worktree:tool-identity-boundary" --proof task-a,task-b

# 错题清零后才允许最终 10 题验收和 1 题马拉松
bun run agent-lab certify --level acceptance --provider airjelly --model lite --plan
bun run agent-lab certify --level marathon --provider airjelly --model lite --plan

# 只诊断 hooks/driver/存储链，不能当产品能力分数；探针也不继承默认模型
bun run agent-lab probe --provider airjelly --model lite --plan
bun run agent-lab probe --executor velar-internal --provider airjelly --model lite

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

这些来源的成熟任务结构、隔离方法和验证方法可以直接复用；题目内容必须落到 VelarOS 的真实工具、
权限、工作区和产物合同上。公开题只在能测到同一系统边界时改造成定制真题，不能为了题量机械换皮。

## 自适应真题 campaign

System、Project、Browser 各自维护 100 个覆盖单元。这 100 题是候选题库，不是每次都跑满的固定套件：

- 题目按 capability、objective、数据形态、风险、生命周期、边界路径、交互和模型要求生成语义签名；
  同一语义的改写题只保留一个，不增加覆盖率。
- 代码、题目、工作区引用、执行体和环境指纹都未变化时，已通过证据直接复用。
- 每批默认最多 12 题，优先未覆盖维度、历史失败和修复后的证明题；普通文本走 Auto，只有明确需要
  图片输入题切到当前实际解析为视觉模型的测试档；普通题继续走 Auto。档位只负责测试路由，最终仍由运行时按具体模型的输入能力 fail-closed 校验。
- 第一个失败默认立即停止。`void` 单列为环境损耗：保留在本轮证据中并触发早停，但不进入能力错题本，
  也不能算模型或系统失败；其他失败先以证据生成临时根因簇，人工或修复 Agent 必须进一步判定是
  evaluation design、prompt、工具设计、工具契约、参数校验、运行时、workspace adapter、模型还是环境问题。
- 产物验收默认忽略大小写，并允许显式声明语言或标签等价组；事实值仍逐项校验。工具轨迹只约束不可替代的
  能力和安全边界，不把某一条实现路径当成唯一正确答案。
- 结构性问题优先修 owner seam。只有证据确认“工具和运行时都提供了正确事实，但模型收到的任务合同
  缺失或矛盾”时，才归类为 prompt 缺陷并改提示词。

错题状态是 `open → diagnosed → fixed → proving → closed`。复发会从 `closed` 重新打开；不能手工跳过
证明直接关闭。确定性问题至少通过原边界和一个未见变体，运行时或模型波动类至少需要三个独立证明。
存在任何未关闭错题时，campaign 停止扩题，最终验收也拒绝启动。

最终 10 题不是第四套普通题库，而是跨安全边界、文件、进程、Office、调度、交互、图片和跨能力的
精选新鲜验收；要求 10/10。其后只跑一题长时间马拉松，覆盖大输入、有界读取、多来源真值、Office
多产物、归档、确认式外部副作用、恢复与最终外部验收。

## 维护边界

- `bun run check:agent-lab` 只验证 schema、CLI、verifier、隔离夹具和单个驱动探针定义，零模型调用。
- `Catalog.ts` 只允许保留 `desktop-driver-probe`；100 题只存在于真实任务覆盖库，不回流成默认产品门。
- 新问题先审计现有任务；能从现有证据定位就不重跑。确需复现时，一次只跑一个案例、一个执行体；
  对比执行体必须由人明确要求。
- 工具或系统错误优先修复 owning seam，再按错题本选择最小独立证明集；不要原样重复失败任务。
