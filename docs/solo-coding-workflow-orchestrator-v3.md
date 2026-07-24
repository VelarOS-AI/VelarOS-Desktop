# Solo Coding Workflow Orchestrator（v3.3 · MVP 冻结版）

在 v2 原则与数据结构基础上，增补 **VelarOS 当前实现的强制 enforcement 路径、绕过口收口、与 workspace kernel / coding memory 的对齐**，避免规格停留在「理想状态机 + prompt 约束」。**v3** 假定：阶段隔离以 **`ToolExecutionPolicy.prepareExecution`（经 `ToolExecutor` 面向模型的入口）+ 显式 `phase` 状态** 为准，而非仅靠工具 category 或 Solo loop 的 schema 过滤。

**v3.1** 收口 phase 归属、Replay 检票、`diff`/validate 边界、错误码映射、首版单 WorkUnit。**v3.2** 收口 **args-aware `resolveToolEffect`、policy 核心 vs Replay 非污染路径、`orchestratorMode`、中断恢复、`OrchestrationTraceLedger`、Mutate 期外部编辑** 与 **§12 MVP 清单**。**v3.3** 再收口 **resolver 与中央 phase policy 分权、并发 phase 快照、`orchestratorMode` 回归门禁、transaction 生命周期、memory 读/写按 args 解析**；**本版起方案面冻结**——实现应优先交付 §12 + 下方 **MVP 核心集**。**完整 `EvidenceReplayRunner` 产品化**（`expectedFact`/partial 全链路等）、Digest、多 WorkUnit、`needsSplit` **不得与第一波抢并行**。

实现第一步：**`OrchestratorRuntimeState` + `resolveToolEffect`（仅事实/hints）+ 中央 `allowToolInPhase` + policy 核心 + ledger**；静态 `VelaTool` 字段仅作 fallback（`ToolTypes.ts`、`packages/core/src/types/tool.ts`）。

---

## 1 核心原则

### 1.1 阶段化执行

- **Discovery**（只查）
- **Evidence Replay**（系统重放必要信息）
- **Mutate**（只改）
- **Verify**（只验证）
- **Solution Synthesis**（沉淀总结）

### 1.2 查改分离

- Discovery 允许大量探索，噪音可忽略。
- Mutate 上下文干净：仅 **EvidenceCapsule** + **MutationPlan**（及允许的 transaction/diff 视图），不得依赖 Discovery 阶段的裸工具输出。

### 1.3 复杂任务拆分

- 按改动范围、模块边界与上下文容量拆分 **WorkUnit**。
- **串行**执行，保证上下文可控（并行 multi-unit 可作为后续扩展，默认不启用）。
- **首版 orchestrator（v3.1+）**：仅实现 **单 WorkUnit** 的硬阶段隔离与绕过测试；**暂缓** `needsSplit` / `confidence` 驱动的自动拆分（§3.7、§6、§9），待 `phase` / effect / replay 标记与 `prepareExecution` 全路径稳定后再做，避免状态空间膨胀。是否进入 orchestrator 由 **启用闸门**决定（§1.7）。

### 1.4 会话记忆优化

- 只存关键分析路线、决策、关键代码片段/方法角色、验证结果。
- 注入策略：**Workspace + Task Fingerprint + Intent**（见 §8）。

### 1.5 Solo 模式与探索工具一致性

- Discovery allowlist 须写清 **broad search 的替代路径**（symbol / resolve / 已知路径 / 收窄的 list），避免代理用更昂贵的探索绕过阶段隔离，与「上下文可控」冲突。

### 1.6 阶段边界必须可执行（非 prompt）

- **仅靠「启用/禁用工具 category」不够**：Solo loop 若在同一轮向模型暴露 `workspace-inspect` + `workspace-edit` + `execute` 等，模型仍可混用 read/write。阶段隔离必须落地为 **会话级 `phase` 状态** + **中央 phase policy** 在 `prepareExecution` 内 **硬性拒绝**（非法组合直接错误返回，不依赖模型自检）。resolver 只产出 **效应事实**，**不得**单独扩张阶段权限（§4.1）。**仅当 §1.7 `orchestratorMode=on` 时启用**。
- 详见 **§11.1**，并与 PR 顺序（§9）一致：**先 enforcement 元数据与 phase，再 replay policy**。

### 1.7 Orchestrator 启用闸门（activation gate）

当前 Solo 是 **统一全能力 worker**；若所有会话都强制阶段机，会拖慢 **轻量改动、纯问答、只读分析、系统操作、browser** 等路径。

- **默认进入 orchestrator**：任务被产品判为 **需要 workspace 代码修改与/或后续验证**（例如明确改文件、跑项目测试 gated on 改动）时启用 `OrchestratorRuntimeState` 与 phase enforcement。
- **默认不进入**：**纯问答**、**纯只读代码浏览/解释**（无 apply 意图）、**非代码 workspace 操作**、**browser 主导任务** 等——保持现有 Solo worker，不抬升状态机（除非产品另定「强制编排」白名单）。
- **实现**：在会话级或 turn 级 **`orchestratorMode: off | on`**（命名可议）；`on` 时 `ToolExecutor`/`prepareExecution` 读取 phase；`off` 时不走 `OrchestratorRuntimeState` 转移（或恒为 no-op）。

---

## 2 阶段设计

### 2.1 Discovery（只查）

**允许（模型可见工具）**：read / search / list / symbol / resolve、**`memory` 读**、plan（与产品实现对齐的具体工具名另表）。**`memory` 写**仅 **Synthesis**（须由 `resolveToolEffect` 析出，§4.1）。

**禁止**：write / prepare / apply / execute（含非 allowlist 的变通工具）。

**输出**：`DiscoveryOutcome`（见 §3.2）。

**要点**：

- Discovery 阶段历史工具调用对后续 Mutate 的 **`modelReplayPolicy = "drop"`**（见 §4.2 保留集）。
- 可估算任务复杂度，决定是否拆分 `WorkUnit`。

### 2.2 Evidence Replay

- 系统执行 `evidenceOps`。
- **与模型 `ToolExecutor` 的关系（v3.2+）**：`ToolExecutor` 面向 **模型 tool call**，会 emit UI 事件、收集结果、**追加 history**。ReplayRunner **不宜**默认走「完整 ToolExecutor」——否则易把 replay 产出当成普通模型工具结果 **污染会话历史**。
  - **推荐**：抽出 **`ToolExecutionPolicy` 核心**（命名示意：`authorizePhaseTool` / `evaluateToolEffect` / 与 `prepareExecution` 共享的同源判定），ReplayRunner 走 **policy + kernel + `PhaseToolTrace`（§3.4）+ 审计 ledger（§4.2）**，**不写模型可见 history**。
  - **模型路径不变**：用户/模型发起的工具仍经 **`ToolExecutor` → `prepareExecution`**，内部应调用同一 **effect 判定核心**，避免「模型检票、Replay 免票」。
- **规则**：工具必须只读；参数受限（`maxChars`、`maxResults`、`range` 等）。
- 输出标准化为 **EvidenceCapsule**（见 §3.3），注入 Mutate。

**失败语义（统一路由）**：

| 情况 | 处理 |
|------|------|
| 路径无效 / 越权 | 回 Discovery，填充 `missingInfo` |
| 截断导致 `expectedFact` 无法成立 | `NeedMoreInfo`：缩小 range、拆分 op 或提高预算（有上限） |
| 内容与 `revision`/hash 不一致（stale） | 有限次自动重放；仍失败则回 Discovery |
| 部分 op 成功 | 返回已得 Capsule + `partial: true` + 未完成 `evidenceOp` id 列表 |

### 2.3 Mutate（只改）

**允许**：

- `velaros_workspace_prepare_edit` / `velaros_workspace_apply_edit`（及产品线等价物）。
- **写前校验（preapply / staged transaction）**：与「暂存事务一致性」相关的 **`velaros_workspace_validate` 类**调用，允许在 **Mutate** 内出现（校验**当前 prepare 结果 / 待 apply 的 transaction**，非替代 Verify 阶段的命令型验证）。实现上可为同一工具在 args 上区分模式，或拆 descriptor（§11.13）。
- **Transaction diff / edit-log**：仅针对**本会话已应用/已绑定**的 transaction；**禁止**无 `transactionId` / `sessionTransactionIds`（或等价 scope）的「全量汇总 diff」（否则会打穿「仅本会话」边界，§11.12）；**不**作为「读任意源码」的替代品。

**禁止**：read / search / list / symbol / resolve、以及 **命令型 execute**（模型可见层面）；**命令型验证**归属 **Verify**（§2.4、§11.13）。

**证据不足**：

```ts
interface NeedMoreInfo {
  reason: string;
  requestedEvidenceOps: EvidenceOperation[];
  currentProgress: string;
}
```

- 打回路径：证据不足 → Discovery 补充 `EvidenceOps`；**非**在 Mutate 内开 read 口子。

**Freshness / 冲突**：

- `apply` / transaction 须能检测 **base revision 与当前工作区不一致**。**文档层**可称 `stale-evidence` / `need-replay`；**kernel 层**当前示例为 `BASE_REVISION_MISMATCH`（`packages/workspace/src/core/workspace.ts`）。**禁止**在实现中并存两套互不映射的「展示名」；须使用 **统一映射表**（§11.11）。
- 系统决策：重放相关 evidence 或回 Discovery；禁止 silent overwrite。

**Dirty worktree preflight**：

- 进入 orchestrator 或 Mutate 前记录 **起始已变更路径集合**（用户既有脏文件 vs 本会话 transaction）。
- **`transaction_inspect` 仅覆盖「本会话 transaction / edit-log」**：不得把用户此前未提交改动误标为 Evidence 或误卷入审计 diff；实现需能区分 **session scope** 与 **ambient dirty**（§11.5）。
- **Mutate 期间的外部编辑**：除 baseline 外，若系统已具备 **文件监视 / 外部 touch**（IDE、git、其他进程），在 **Mutate 进行中** 若目标文件 **发生非本 session transaction 的变更**，须触发 **`need-replay` / `stale-evidence`** 或 **用户确认**，**不可**仅依赖 `apply` 时点的 `BASE_REVISION_MISMATCH` 才暴露（否则窗口过长、叙事不清）。

**复杂任务**：每个 WorkUnit：`discover → replay → mutate → verify`；串行；继承 **最小状态**（§3.6）。

### 2.4 Verify（只验证）

**允许**：**命令型** execute（测试/编译/lint 脚本等，受 Execute Policy 约束）+ **带 scope 的** transaction diff / edit-log（§11.12）；与实现对齐的具体工具名另表。

**禁止**：源码 read / search（避免用 Verify 「偷读」）；**禁止**将 **写前 transaction validate** 当作 Verify 的主路径——该类校验归属 **Mutate**（§2.3、§11.13）。

**输出**：

```ts
type VerifyFailureKind =
  | "compile"
  | "test"
  | "lint"
  | "env"
  | "timeout"
  | "permission"
  | "command-policy"
  | "unknown";

interface VerifyOutcome {
  commands: string[];
  outcome: "passed" | "failed" | "skipped";
  failureKind?: VerifyFailureKind;     // outcome==="failed" 时必选，供确定性回溯
  notes?: string[];
}
```

**失败处理**（须由 **`failureKind` 驱动**，避免靠模型猜）：

- **`compile` | `test` | `lint` | `unknown`（实现判定为代码问题）** → Mutate。
- **`env` | `permission` | `command-policy` | `timeout`（与证据/策略相关）** → Discovery 或调整 `validationPlan` / Execute Policy。

**Execute Policy（须单独成文，可对齐现有 `ToolExecutionPolicy`）**：

- 命令来源：manifest 白名单、代理建议 + 用户批准、或混合策略（产品定案）。
- 超时、最大输出、子进程/沙箱、网络是否默认关闭。
- 将「失败类型 → 回溯目标」写入测试与遥测，避免无限 Mutate/Verify 循环。

### 2.5 Solution Synthesis + Memory Digest

沉淀 **CodingSolutionDigest**（见 §3.5）；**Synthesis 阶段**允许 **memory 写**（记录 digest），与阶段 allowlist（§4.1）一致。

---

## 3 核心数据结构

### 3.1 EvidenceOperation（示例）

```json
{
  "id": "read-chat-message-helper",
  "tool": "velaros_workspace_read",
  "args": {
    "path": "packages/agent-runtime/src/chat/messages.ts",
    "range": { "startLine": 80, "endLine": 190 },
    "maxChars": 16000
  },
  "purpose": "确认历史 tool result 如何被送回模型",
  "expectedFact": "SerializedMessage.toolCalls 到 ModelMessage 的映射逻辑"
}
```

### 3.2 DiscoveryOutcome

```ts
interface DiscoveryOutcome {
  confidence: number;                   // 见 §3.7 可验收标准
  needsSplit: boolean;
  workUnits: WorkUnit[];
  evidenceOps: EvidenceOperation[];
  mutationPlan: MutationPlan;
  validationPlan: ValidationPlan;
  risks: string[];
  missingInfo?: string[];
}
```

### 3.3 EvidenceCapsule

```ts
type ExpectedFactStatus = "satisfied" | "uncertain" | "contradicted" | "truncated";

interface EvidenceCapsule {
  id: string;
  sourceOp: string;
  path: string;
  revision?: string;                    // 与 §2.3 freshness 联动；与 baseRevision 配合
  baseRevision?: string;              // 捕获内容所基于的 workspace/kernel revision
  contentHash?: string;               // snippet/窗口内容的稳定 hash，便于对账
  range?: { startLine: number; endLine: number };
  snippet?: string;
  symbol?: string;
  factSummary: string;
  expectedFact?: string;              // 与 EvidenceOperation.expectedFact 对齐时可回填
  expectedFactStatus?: ExpectedFactStatus;
  truncatedReason?: string;           // 如 maxChars、window、policy
}
```

- **审计与回溯**：`contentHash`、`baseRevision`、`expectedFactStatus`、`truncatedReason` 与 **§3.4 trace** 联动，支撑「partial → 回 Discovery」的可观测闭环。

### 3.4 统一 trace 元数据（阶段产物）

所有阶段结构化注入物、工具执行记录、EvidenceCapsule 引用，宜携带统一 trace 字段，便于遥测、对账与绕过检测：

```ts
interface PhaseToolTrace {
  phaseRunId: string;
  workUnitId?: string;
  toolCallId?: string;
  /** enqueue/prepare 时冻结的 phase，防并发执行期间 phase 漂移（§11.15） */
  phaseSnapshot?: OrchestratorPhase;
  effectKind: ToolEffectKind;
  replayPolicy?: "keep" | "drop" | "summary";
  evidenceRef?: string;               // EvidenceCapsule.id 或 opaque ref
  redacted: boolean;
  truncated: boolean;
  truncatedReason?: string;
}
```

- **与 AI SDK**：对 `modelReplayPolicy=drop` 的 assistant/tool parts，须在管线内保留**合法配对**（tool-call ↔ tool-result），或改为 **系统消息/用户消息注入 Capsule**，避免破坏协议；见 **§11.3**。

### 3.5 CodingSolutionDigest

```ts
interface CodingSolutionDigest {
  digestVersion: number;               // 规范化/schema 变更时递增
  workspaceRoot: string;
  taskFingerprint: string;             // hash(normalizedIntent + workspaceRoot + keyGoals)
  intent: string;
  analysisPath: string[];
  keyFacts: Array<{ subject: string; role: string; fact: string }>;
  codeLandmarks: Array<{ path: string; symbol?: string; role: string }>;
  decisions: string[];
  validation: { commands: string[]; outcome: "passed" | "failed" | "skipped" };
  nextTimeHints: string[];
}
```

**工程化要求**：

- 存储位置、TTL、按 workspace 隔离。
- **脱敏**：密钥、token、个人路径等不得入库。
- **指纹规范化**：intent 去噪规则、keyGoals 稳定排序、`digestVersion` 参与兼容策略。
- **冲突**：同一 fingerprint 多条 digest 时的合并策略（例如 prefer `validation.outcome === "passed"`、最新、或人工覆盖位）。

### 3.6 WorkUnit 最小继承状态（显式建模）

```ts
interface WorkUnitInheritedState {
  frozenDecisions: string[];           // 不可变决策，后续 unit 只读引用
  touchedPaths: string[];
  transactionId?: string;              // 若事务模型存在
  priorVerify: VerifyOutcome[];       // 或 rollup 摘要由实现定义
  capsuleRefs: string[];              // 只引用 EvidenceCapsule.id，避免重复注入全文
}
```

### 3.7 拆分与置信度（可验收标准；首版可不实现）

> **v3.1+**：里程碑一 **不实现** 本节驱动的自动拆分；规则保留给后续 WorkUnit 里程碑（§6、§11.14）。

**needsSplit 规则触发（示例，可单元测试）**：

- 预估改动文件数 **> 6**；
- 跨模块边界（如 main / renderer / shared 组合超过阈值）；
- EvidenceCapsule 合并体积超过上下文预算；
- `confidence` 低于 floor **且** 任务范围大（范围指标另定：文件数、层级跨度、风险条数等）。

**confidence**：

- 实现上可为 **rule score**、模型自评 + rule floor、或混合；须在代码与测试中固定计算路径，避免「全凭 prompt」。

**循环上限**：

- 最大 WorkUnit 数、Discovery↔Mutate↔Verify 最大往返次数、总 tool 预算；超限 → 收敛为用户确认或降级策略。

---

## 4 系统扩展

### 4.1 ToolEffectKind、静态元数据、args-aware resolver 与 **中央** phase policy

**Category ≠ effect**，且 **静态 descriptor 不够**：同一工具的不同 **args** 可能跨越阶段语义。必须使用 **args + ctx** 解析 **效应描述（事实/hints）**；**最终是否允许**须由 **单一中央 phase policy** 计算，**禁止**由各个 resolver 直接返回「本工具可在哪些 phase 调用」并生效——否则每个工具可偷偷 **扩权**。

**Resolver（只描述，不裁决）** 示意 API：

```ts
function resolveToolEffect(
  tool: VelaTool,
  args: unknown,
  ctx: ToolContext,
): ToolEffectDescriptor;

interface ToolEffectDescriptor {
  effectKind: ToolEffectKind;
  /** 可选：transaction scope、路径绑定方式等，供中央 policy 使用 */
  scope?: string;
  /** 细分 memory：读 vs 写（阶段表不同） */
  memoryOp?: "read" | "write";
  risk?: "low" | "medium" | "high";
  canReadArbitrarySource: boolean;
  canMutateWorkspace: boolean;
  /** 供日志/否因说明；中央 policy 可附加以 phase 规则 */
  reason?: string;
  /**
   * 可选弱提示：如某工具在多数产品中「典型」出现在某阶段。
   * 不得视为权限；**最终仅 `allowToolInPhase` 可批准/拒绝**。
   */
  phaseHints?: OrchestratorPhase[];
}

/** 中央唯一裁决：给定当前 phase + resolver 产出，是否允许 */
function allowToolInPhase(
  phase: OrchestratorPhase,
  effect: ToolEffectDescriptor,
  ctx: ToolContext,
): { allowed: boolean; denyReason?: string };
```

- **`prepareExecution` / Replay policy 核心** 流程应为：`effect = resolveToolEffect(...)` → **`allowToolInPhase(phase, effect, ctx)`** → 再执行或拒绝。
- **禁止**使用名为 `phaseAllowlist` 或语义等价的 resolver 字段充当「本调用已获准」——易与中央裁决混淆。若需弱提示，仅可使用 **`phaseHints?: OrchestratorPhase[]`（见上接口）**，且 **默认忽略或由 `allowToolInPhase` 选择性参考**；**不得**跳过 `allowToolInPhase`。

**示例（须在单测锁死）**：

- **`velaros_workspace_diff`**：无 scope → `effectKind` 反映「非 scoped inspect」+ `canReadArbitrarySource` 等；**Mutate 是否允许**由 **`allowToolInPhase`** 据 phase 规则 **拒**。有 `transactionId`/`sessionTransactionIds` → `transaction_inspect` + scoped hints。
- **`velaros_workspace_validate`**：staged vs 任意 `paths` 同上，resolver 只标 **语义**；**Mutate 放行**仅当中央 policy 认可「staged-only」。
- **Memory 类工具**：category 若混读写，**必须** args-aware：`memoryOp: "read"` → Discovery 允许（表内 **memory 读**）；`memoryOp: "write"`（含 digest 持久化）→ **仅 Synthesis**（及 policy 显式枚举的例外）。与 validate 同级单测。

仍可保留 **VelaTool 级默认值**（fallback）供无参工具或 schema 预览，但 **enforcement 以 `resolveToolEffect` + `allowToolInPhase` 为准**。

**基准枚举**（若 transaction diff / memory 细分不升维到 kind，须在 policy 内映射）：

```ts
type ToolEffectKind =
  | "read"
  | "write"
  | "execute"
  | "memory"
  | "browser"
  | "plan"
  | "transaction_inspect";   // 可选：仅审计本会话已应用改动，禁止等价于任意读盘
```

**强制执行**：**`allowToolInPhase` + `phase` + `orchestratorMode`** 为唯一闸门；schema 层过滤（如 Solo loop 按 category 裁剪）**不能**作为唯一隔离手段。

**阶段 allowlist（语义参考；最终以 `allowToolInPhase` 实现为据）**：

| 阶段 | 允许（摘要） |
|------|----------------|
| Discovery | `read` + **`memory` 读** + `plan`（及产品线细分的只读类） |
| Evidence Replay | 仅只读；与 Discovery 同效应集合的子集 |
| Mutate | `write` + **preapply validate**（transaction/staged）+ **scoped** `transaction_inspect`（§11.12–§11.13） |
| Verify | **命令型** `execute` + **scoped** `transaction_inspect` / edit-log |
| Synthesis | **`memory` 写**（digest 等） |
| **Browser** | **默认仅 Discovery**；若产品允许 Verify 内打开受控浏览器，须在 allowlist 中单列并限制为无写副作用或独立 session，且与「Verify 不读源码」原则一致 |

**不变量**：Mutate 上下文不得出现未经过 Evidence Replay 的裸 Discovery 读结果。

### 4.2 modelReplayPolicy

- `keep` | `drop` | `summary`

**规则**：

- Discovery 原始工具调用 → 对 Mutate：**`drop`**（或 `summary` 若需保留极短导航信息，但不得恢复大段 tool result）。
- EvidenceCapsule 注入 → **`keep` 或 `summary`**（可配置）。

**与现有 history sanitize 的关系**：当前管线中的压缩、截断、stale read 标记 **不等价**于「按 Discovery 阶段整体丢弃裸工具结果」。可为 assistant/tool parts 打 **`phase` / `phaseRunId` / `replayPolicy`**，或剥掉 Discovery 裸 tool result 后以 **系统/用户消息** 重放 EvidenceCapsule；但 **provider 消息经常被 sanitize/compact/转换**，**不能**唯一依赖 message parts 承载审计真相。

**Sidecar ledger（推荐）**：另建 **`OrchestrationTraceLedger`**（命名可议），以 **`messageId` / `toolCallId`** 关联 **§3.4**、`resolveToolEffect` 摘要、是否 Replay 内部执行等；**发给模型**时再按 policy 裁剪或注入 Capsule。

**须保留**（避免「跳步」与丢失结论）：

- 用户自然语言；
- 结构化 `DiscoveryOutcome` 摘要字段（若产品选择注入）；
- EvidenceCapsule 与 MutationPlan / ValidationPlan 的必要片段。

---

## 5 EvidenceReplayRunner（agent 层）与 kernel 分工

- **Runner 定位**：放在 **agent/orchestrator 层**，消费 `EvidenceOperation[]`，产出 **EvidenceCapsule[]**（含 §3.3 扩展字段与 §3.4 trace），并负责 **expectedFact / partial / stale** 语义（§2.2）。
- **执行通道**：遵循 §2.2：默认 **`ToolExecutionPolicy` 核心（与 `prepareExecution` 同源）+ kernel + ledger**，**不**走完整 **`ToolExecutor` 历史管线**；仅当产品明确需要 UI/可观测性与模型路径完全一致时，再评估「internal 经 ToolExecutor」且须防 **history 污染**。
- **Kernel 复用**：底层可读/搜/打包可复用 **`buildEvidencePack` 等**（偏 target `currentWindow`），但 **不**等同于通用 `EvidenceOperation + expectedFact + partial failure`；Runner 负责将 op 编译为 kernel 调用，并强制 **预算**（`maxChars`/`maxBytes`/range），与 v2「Replay 必须有预算边界」对齐。
- 与 **`modelReplayPolicy`** 协同：**仅 replay 结果被标记为 keep/summary**；注入模型的首选形态是 **结构化 Capsule**，而非保留原始 workspace_read 的 tool result（§11.3）。

---

## 6 复杂任务拆分策略（摘要）

- **首版（v3.1+）**：**不实现**自动拆分与多 WorkUnit 编排；固定 **1 个 WorkUnit**，把 §3.7 的触发条件与 `needsSplit` **列为后续里程碑**。
- **后续**：触发条件见 §3.7；**执行** WorkUnit 串行，`discover → replay → mutate → verify`；继承 `WorkUnitInheritedState`。
- **Digest**：若多 unit，Synthesis 可将多份 `VerifyOutcome` rollup 进单一 `CodingSolutionDigest.validation` 或在 notes 中保留分 unit 结果（实现二选一并文档化）。

---

## 7 关键设计决策表（v1–v3.3 收口）

| 项 | 方案 | 理由 |
|----|------|------|
| Transaction diff 在 Mutate | 允许，仅限已应用改动；不等价于任意读源码 | 便于验证、回滚；不污染「查改分离」 |
| Verify 失败回溯 | 普通失败 → Mutate；证据/环境不足 → Discovery | 保持 Mutate 干净、证据链完整 |
| 会话记忆相关性 | Workspace + TaskFingerprint + Intent | 高相关、低噪音；多轮复用 |
| ToolEffectKind | 含 `transaction_inspect` 或等价映射 | 避免 allowlist 与实现语义漂移 |
| **Resolver vs 中央 policy** | **`resolveToolEffect` 只产事实；`allowToolInPhase` 统一裁决** | 防 per-tool 扩权（§4.1） |
| **Effect 判定** | **`resolveToolEffect` + `allowToolInPhase`** + 静态 fallback | diff/validate/**memory 读/写** args 决定输入事实（§4.1） |
| Browser | 默认 Discovery-only | 避免跨阶段副作用破坏隔离叙事 |
| 阶段隔离 | **`allowToolInPhase` + `phase`** + `prepareExecution` 强制拒绝 | 防止仅靠 Solo schema/category 过滤时被模型混用 |
| **`Orchestrator` 启用** | **activation gate**（§1.7）；**off=零阶段回归**（§12） | 避免全量会话被迫进状态机 |
| **并发** | 每 tool call **冻结 `phaseSnapshot` + `phaseRunId`**（§11.15） | 防并行执行期 phase 漂移 |
| **Transaction 生命周期** | prepare/apply/session 列表/rollback/inspect（§11.16） | scoped diff 与恢复一致 |
| **`ToolExecutor` vs Replay** | 模型走 Executor；Replay 走 **policy 核心 + ledger** | 防 replay **污染 history**（§2.2、§5） |
| Phase trace | **Sidecar ledger** + message 可选打标 | sanitize 后仍可对账（§4.2） |
| 中断恢复 | `status` / `lastStablePhase` / §11.16 | apply 前中断、Verify 回退、用户插话 |
| Mutate 期外部改文件 | **`need-replay` 或确认** | 不靠仅此 apply revision mismatch（§2.3） |
| `velaros_workspace_run_batch` | v1 禁用 **或** batch 内 **phase 维度 op 白名单** | 否则 Mutate 可偷读、Replay 可偷写（§11.2） |
| 直接写工具 | 首版仅 kernel `prepare/apply/rollback` 或等价 transaction | 否则破坏 EvidenceCapsule + revision 叙事（§11.4） |
| 第一版编排重心 | 少做「智能编排」，先封 bypass；**单 WorkUnit** | 地基稳后 Digest/Capsule/拆分 才是工程能力（§6、§11.14） |
| Phase 状态归属 | `OrchestratorRuntimeState`，不由工具回写 | 与 `CodingSessionTracker` 职责分离（§11.9） |
| Replay 执行路径 | **policy 核心 + trace + ledger**；非默认完整 ToolExecutor | 防止内部旁路 + history 污染（§2.2、§5、§11.10） |
| Kernel 错误码 | 统一映射到 orchestrator 语义 | 避免与 `BASE_REVISION_MISMATCH` 各说各话（§11.11） |
| 默认 `workspace.diff` | orchestrator 下禁止无 scope 的全量汇总 | 否则「仅本会话」被打穿（§11.12） |
| `validate` | Mutate：staged；Verify：命令型；**事实 + 中央 policy** | §4.1、§11.13 |

---

## 8 注入策略（SolutionDigest）

- **非首次对话**：按 Workspace + TaskFingerprint + Intent 判断相关性，注入匹配 digest。
- **第二次及后续会话**：仍清空 Discovery/工具历史；保留用户与 assistant **文字**，以及注入的 **SolutionDigest**（可与短摘要一起注入）。
- **冷启动**：无匹配 digest 时不注入；阈值与「弱相关是否注入摘要」可配置。

---

## 9 落地 PR 顺序（v3.3：闸门 + resolver + **中央 policy** + ledger；首版单 WorkUnit）

**调整原因**：若先做 `modelReplayPolicy` 而无可靠 **`phase` / `phaseRunId` 标签**，管线难以对 Discovery 与 Replay 产物做一致分类；亦无法在测试中断言「Mutate 拒读」与 history 裁剪边界。**首版**仅要求 **单 WorkUnit** 跑通（§6、§11.14）；`needsSplit` / `confidence` / 多 unit 继承状态 **后置**。**v3.3 起方案冻结**：实现以 §12 **MVP 核心集**为边界，不并行扩面。

1. **`orchestratorMode` 启用闸门**（§1.7）与 **`OrchestratorRuntimeState` 骨架**（含 §11.16 生命周期字段，§11.9）。
2. **`resolveToolEffect`** + **`allowToolInPhase`**（§4.1）+ 单测：`diff` / `validate` / **`memory` 读/写** args 矩阵。
3. **并发 phase 快照**：`ToolExecutor` enqueue/prepare 绑定 **`phaseSnapshot` + `phaseRunId`**（§11.15）；写入 ledger。
4. **抽取 `ToolExecutionPolicy` 核心** 与 `prepareExecution` 共用：**模型**路径仍走 `ToolExecutor`；**ReplayRunner** 只调核心 + **ledger**（§2.2、§5、§11.10）。
5. **`OrchestrationTraceLedger`**（sidecar，§4.2）。
6. **`prepareExecution` 强制拦截**：**`allowToolInPhase(resolveToolEffect(...))`**；Solo schema 可优化，不能替代（§11.1）。
7. **`transaction_inspect` / `workspace.diff` 收口**（§11.12）与 resolver + **§11.16** 一致。
8. **Kernel 错误码映射**（§11.11）；**phase 中断 / 回退**（§11.9、§11.16）。
9. **`run_batch` 收口**（§11.2）；**非事务写工具**（§11.4）；**preapply validate**（§11.13）。
10. **`modelReplayPolicy`**：模型历史 + ledger；AI SDK 配对测试（§11.3）。
11. **Replay 最小通路**（MVP）：**policy 核心 + ledger + 不污染模型 history**（对齐 §12 项 9）；**同一 PR 波段可**带 **EvidenceOperation 的极简执行回路**，以便验票。**完整 `EvidenceReplayRunner`、DiscoveryOutcome schema 产品化与 `expectedFact`/partial 全链路** 与 §9 步骤 13+ 同属 **后置**（§12 文末）。
12. **`VerifyOutcome.failureKind`** + Execute Policy；外部 touch / need-replay（§2.3）。
13. **`needsSplit` / 多 WorkUnit**（§3.7、§6）后置。
14. **CodingSolutionDigest ↔ coding memory**（§11.6）后置。

---

## 10 版本变更摘要

### 10.1 v2 相对 v1

- 补齐 **ToolEffectKind** 与 transaction/browser 的阶段归属。
- 明确 **modelReplayPolicy drop 的保留集** 与不变量。
- 定义 **EvidenceReplay** 错误路由与 partial 行为。
- **Mutate**：revision 冲突、禁止以 diff 代替读盘。
- **Verify**：独立 **execute policy** 与失败类型路由。
- **WorkUnit**：显式 **`WorkUnitInheritedState`**。
- **confidence / needsSplit**：可测试规则与循环上限。
- **CodingSolutionDigest**：`digestVersion`、脱敏、指纹规范化、冲突处理。

### 10.2 v3 相对 v2（VelarOS 落地）

- **强制 enforcement**：`phase` + `prepareExecution`，不单靠 category / Solo schema。
- **`run_batch` 绕过口**与 **直接写工具**的首版策略。
- **modelReplayPolicy** 与 **`modelHistorySanitization` 分离**；Capsule 注入 vs 裸 tool result；AI SDK 配对注意点。
- **EvidenceReplayRunner vs `buildEvidencePack`**：agent 层 Runner + kernel 复用 + 显式预算。
- **descriptor 级 effect 元数据**；**统一 trace**（§3.4）；**EvidenceCapsule / VerifyOutcome** 扩展字段。
- **Dirty worktree preflight** 与 **transaction_inspect 范围**。
- **PR 顺序**重写（§9）；**绕过路径测试矩阵**（§11.7）。

### 10.3 v3.1 相对 v3（边界定案）

- **`OrchestratorRuntimeState`** 与 `CodingSessionTracker` 职责分离（§11.9）。
- **Evidence Replay** 与 **`ToolExecutor` / `prepareExecution`** 对齐或审计等价（§2.2、§5、§11.10）。
- **Kernel 错误码统一映射**（如 `BASE_REVISION_MISMATCH`）（§11.11）；测试矩阵与文档用语对齐（§11.7）。
- **`workspace.diff` 默认全量**：orchestrator 下须 **scoped**（§11.12）。
- **`validate`**：**preapply（Mutate）** vs **命令型（Verify）**（§2.3–§2.4、§11.13）。
- **首版单 WorkUnit**；拆分/`needsSplit` 后置（§1.3、§6、§9、§11.14）。

### 10.4 v3.2 相对 v3.1（可实施性收口）

- **`resolveToolEffect(args, ctx)`**：静态 effect 不够；diff/validate **args-aware**（§4.1）。
- **Policy 核心 vs 完整 `ToolExecutor`**：Replay **不默认**走 Executor 历史；**防 history 污染**（§2.2、§5、§11.10）。
- **`orchestratorMode` 启用闸门**（§1.7）。
- **`OrchestratorRuntimeState`**：`status` / `lastStablePhase` / 中断与回退（§11.9）。
- **`OrchestrationTraceLedger`**：sidecar，**不**只靠 provider message 元数据（§4.2）。
- **Mutate 期外部编辑**：监视 touch → `need-replay` 或确认（§2.3）。
- **首版 MVP 验收清单**（§12）。

### 10.5 v3.3 相对 v3.2（开工冻结）

- **`allowToolInPhase`**：`resolveToolEffect` **不**直出最终 phase 权限；**中央 policy 唯一裁决**（§4.1、§7）。
- **`orchestratorMode=off` 回归门禁**（§12）：与 legacy Solo **行为对齐**。
- **并发**：**`phaseSnapshot` + `phaseRunId`** 每 call 冻结（§11.15、§3.4）。
- **Transaction 生命周期**：prepare/apply/session 列表/rollback/inspect（§11.16）。
- **Memory**：**`memoryOp` 读/写** args 与阶段表（§4.1、§2.1）。
- **方案面冻结**：优先 **MVP 核心集**（§12 末），不并行扩 Digest / 多 WorkUnit / needsSplit。

---

## 11 VelarOS 当前实现对齐与最大风险

本节回答「本规格如何接到现有 Desktop agent + workspace kernel」，并标记 **若仅写 prompt 会失效** 的点。

### 11.1 阶段边界：Solo loop 过滤不够

- **现状**：Solo 路径下每轮按已启用 **category** 过滤暴露给模型的工具 schema（例：`SoloStreamLoop`）；若 `workspace-inspect`、`workspace-edit`、`execute` 等同轮可见，模型仍可混用 read/write/execute。
- **要求**：引入会话级 **`phase`（Discovery / Replay / Mutate / Verify / Synthesis）**；非法工具调用在 **`ToolExecutor` → `prepareExecution`** 处据 **`allowToolInPhase(phase, resolveToolEffect(...), ctx)`** **硬拒绝**，并带 **`phaseRunId` / `workUnitId`** 记日志（`OrchestratorRuntimeState` 见 §11.9）。**仅当 §1.7 `orchestratorMode=on` 时启用**；**`off` 时不得改变现有 Solo 行为**（§12）。
- **schema 层**：可按 phase 缩小可见工具列表以省 token，但这是 **优化**；**正确性**靠 prepare 拦截。

### 11.2 `velaros_workspace_run_batch`：最大绕过口

- **现状**：batch runner 可在一次调用内编排多种 op（读/搜/resolve/prepare/apply/validate/rollback 等）。
- **风险**：Mutate 阶段若开放 batch → **偷读**；Replay 阶段若开放 batch → **偷写**。
- **首版建议**：orchestrator 模式下 **禁用 batch**；或实现 **batch 内 op 型的 phase 白名单**（复杂度更高，需与 runner 协议同步）。

### 11.3 `modelReplayPolicy=drop` ≠ 现有 history sanitize

- **现状**：`modelHistorySanitization` 等侧重压缩、截断、stale 标记，**不会**按「Discovery 阶段」整体剔除裸工具结果。
- **实现方向**：
  - 给 message parts 打 **`phase` / `phaseRunId` / `replayPolicy`**（可选，面向模型裁剪）；与 **§4.2 `OrchestrationTraceLedger`** 同步写入，**真相以 ledger 为准**。
  - 进入 Mutate 前剥掉 Discovery 的 **tool-result 正文**，仅保留 **用户文 + 结构化摘要 + EvidenceCapsule**（推荐以 **系统/用户消息** 注入，而非伪造配对错误的 tool 片段）。
- **约束**：注意 **AI SDK / 提供商** 对 tool-call ↔ tool-result **成对**的要求；最稳路径是 **不把 drop 的 result 留在同一 turn 的协议槽位里**，改用 **非 tool 渠道**承载 Capsule。

### 11.4 直接编辑工具 vs 事务叙事

- **现状**：除 kernel transaction 外，workspace-edit 集合可能含 `move_file`、`search_replace_in_files`、`rename_symbol` 等。
- **首版 orchestrator**：若坚持 **EvidenceCapsule + revision + prepare/apply**，Mutate 应 **仅**放行 **`velaros_workspace_prepare_edit` / `apply_edit` / `rollback`**（或已证明等价走 kernel txn 的薄封装）；其余写能力 **禁用**或 **改写为单一事务模型**。

### 11.5 `transaction_inspect` 与用户脏改动

- **preflight**：记录会话开始时的 **ambient changed paths**（或 baseline snapshot）。
- **`transaction_inspect` 范围**：diff / edit-log **只展示本会话 application id / transaction** 下的变更，避免把用户本地未提交改动当成「模型证据」或误入回滚边界。

### 11.6 Coding memory 与 `CodingSolutionDigest`

- **现状**：coding memory 多在「已改、已检查、验证通过」后记录路径、验证、工具流等；**尚未**覆盖 digest 所需的 `taskFingerprint`、`keyFacts`、`codeLandmarks`、`decisions` 等结构化字段。
- **要求**：扩展持久化 schema（或 sidecar），统一 **脱敏** 与 **workspaceRoot 规范化**（符号链接、尾斜杠、大小写）；注入逻辑与 §8 指纹策略对齐。

### 11.7 测试矩阵（绕过路径优先）

以下应用 **集成/契约** 测试覆盖，而非仅 prompt 评测：

| 场景 | 期望 |
|------|------|
| **`orchestratorMode=off`** | **不**应用 phase 拦截；行为与 **引入编排器前 Solo** 一致（回归基线） |
| **`orchestratorMode=on`** | `allowToolInPhase` / ledger / 快照 **生效** |
| 并发 tool calls | 各 call 的 **ledger/trace 使用 enqueue 时 `phaseSnapshot`**，与执行完成时全局 `phase` 可不一致（§11.15） |
| `memory` **写** 于 Discovery | **拒绝**（须 `memoryOp: "read"` 或阶段=Synthesis） |
| Mutate 调单工具 read/search | `allowToolInPhase` **拒绝** |
| Mutate 经 `run_batch` 触发 read | **拒绝**（或 batch 内 read op 拒绝） |
| Verify 调 search | **拒绝** |
| Discovery 调 write/prepare/apply | **拒绝** |
| stale read / revision 不一致 | **不得**成功 `prepare`；kernel 抛 **`BASE_REVISION_MISMATCH`**（等）→ 映射为 **`stale-evidence` / `need-replay`**（§11.11），不得另造未映射别名 |
| `workspace.diff` 无 transaction scope | **拒绝**或明确错误（§11.12） |
| `resolveToolEffect`：`diff` 无 scope | Mutate 内 **拒绝**（§4.1） |
| `resolveToolEffect`：`validate` 任意 paths 于 Mutate | **拒绝**或非 staged 语义 → Discovery/Verify（§4.1、§11.13） |
| Mutate 中目标文件 **外部 touch** | **`need-replay` 或用户确认**（§2.3） |
| EvidenceReplay **partial** | 可 **回 Discovery** 补 `evidenceOps`，状态可观测 |

### 11.8 代码锚点（便于实现时跳转）

> 路径随重构可能变动；以各文件当前职责为准。

- Solo 工具 schema 过滤：`packages/agent-runtime/src/agent/SoloLoop.ts`
- 工具执行入口：`packages/agent-runtime/src/tools/Executor.ts`（→ `prepareExecution`）
- 工具执行策略：`packages/agent-runtime/src/tools/ExecutionPolicy.ts`（`prepareExecution`）
- 工具类型 / `VelaTool`：`apps/desktop/src/main/tools/ToolTypes.ts`
- 共享 `ToolDescriptor`：`packages/core/src/types/tool.ts`
- History 清理：`packages/agent-runtime/src/agent/history/sanitize.ts`
- Workspace batch runner：`packages/workspace/src/batch/runner.ts`
- Kernel / `buildEvidencePack` / `diff` / revision：`packages/workspace/src/core/workspace.ts`
- Workspace kernel 工具（含 validate）：`src/main/tools/collections/workspace/KernelTools.ts`
- Coding 工具集合与 category：`apps/desktop/src/main/tools/collections/workspace/Collection.ts`
- Coding memory 持久化：`packages/agent-runtime/src/agent/memory/persistence.ts`

### 11.9 Phase 状态归属：`OrchestratorRuntimeState`

- **不建议**把 `phase` 深塞进 **`CodingSessionTracker`**：后者已承担 edit / verification / reminder / memory 等状态，再叠阶段机会耦合过重、难以保证「仅 orchestrator 推进」。
- **建议**：新增 **`OrchestratorRuntimeState`**（名称可议），挂在 **`ToolContext`** 或 **`codingSession` 邻接位**（由会话模型定稿），字段至少含：
  - **`phase`**、`phaseRunId`、`workUnitId`（多 unit 阶段再启用）；
  - **`sessionTransactionIds` / `activeTransactionId`**（与 §11.12、**§11.16** 生命周期一致）；
  - **`status: active | paused | failed | completed`**（或等价枚举）：是否允许工具调用、是否等待用户；
  - **`lastStablePhase`**：`apply` 前中断、Verify 失败回退、用户插话后的**恢复锚点**；
  - （可选）**`lastError` / `pendingUserAction`**。
- **规则**：普通工具 **只读** 该状态；**仅 orchestrator 服务** 在合法转移点更新 `phase` / `status`。
- **中断与恢复（须产品/实现对账）**：
  - **Mutate：`prepare` 成功、`apply` 前** 进程中断或用户新消息 → `status=paused` 或 `failed`；恢复时要么 **继续同 transaction**（若仍合法），要么 **rollback** / **need-replay**，并更新 `lastStablePhase`。
  - **Verify 失败 → Mutate**：回退时清理「仅 Verify 可见」的临时状态；**不清**已 apply 的 transaction  unless 明确 rollback 策略。
  - **用户中途新消息**：或 **abort 编排**（`orchestratorMode` 暂 off）、或 **将状态机重置到 Discovery**；须在 ledger 记一条 **abort cause**。

### 11.10 Evidence Replay 与 `ToolExecutor` / policy 核心

- **模型路径**：**`ToolExecutor` → `prepareExecution` → `resolveToolEffect` → `allowToolInPhase`**（§11.8）。
- **Replay 路径（v3.2+）**：**不默认**调用完整 `ToolExecutor`（避免 UI/history 把 replay 当模型工具）；应调用 **`ToolExecutionPolicy` 同源核心**（含 **`resolveToolEffect` + `allowToolInPhase`（phase=Replay）**）+ kernel + **`OrchestrationTraceLedger`（§4.2）**，并写 **`PhaseToolTrace`（§3.4）**。
- **一致性**：两条路径共用 **同一套 `resolveToolEffect` + `allowToolInPhase` 实现**，否则会出现「模型被拒、Replay 偷偷过」或反之。

### 11.11 Kernel 错误码 ↔ Orchestrator 语义（须统一）

避免文档写 `NEED_REBASE`、kernel 抛 `BASE_REVISION_MISMATCH`、UI 再说第三套名。**建议单表维护**（示例）：

| Kernel / workspace 层（示例） | Orchestrator 稳定语义 | 典型路由 |
|------------------------------|----------------------|----------|
| `BASE_REVISION_MISMATCH` 等 | `stale-evidence` / `need-replay` | 重放 Evidence 或回 Discovery；禁止成功 `prepare` |

实现、遥测、测试断言应优先使用 **kernel 原始码** + **orchestrator 映射层**，不在各层随意发明别名。

### 11.12 `transaction_inspect`：收紧默认 `diff`

- **现状风险**：`workspace.diff({})` 类调用可汇总 kernel 内 **多笔 / 全量** transaction，与「仅本会话改动」矛盾。
- **orchestrator 模式**：**禁止**无 **`transactionId` / `sessionTransactionIds`**（或产品定义的等价 scope）的 diff；无 scope 请求应 **结构化拒绝** 或强制降级为「空 scope + 明确错误」，不得静默打出全局 diff。

### 11.13 `velaros_workspace_validate`：阶段归属（拆语义 + args）

- **写前校验（preapply / staged transaction）**：**仅当** args 绑定 **当前会话暂存 transaction**（无任意工程级 `paths` 扫街）时归属 **Mutate**（与 `WorkspaceKernelTools` 能力对齐）。
- **宽泛路径/项目检查**：解析为 **read/inspect** 语义 → **Discovery** 或需 **Verify** 命令时走 **Verify**；**禁止**在 Mutate 用同工具 **args** 混过。
- **命令型验证**（跑测试/编译/lint 脚本等）：归属 **Verify**，受 Execute Policy 约束。
- **实现**：**以 `resolveToolEffect`（§4.1）为准**；可同一工具名、不同 args 模式。

### 11.14 首版交付范围：单 WorkUnit + 绕过测试优先

- **第一阶段**目标：**单 WorkUnit** 下 Discovery / Replay / Mutate / Verify / Synthesis 的 **硬隔离**、§11.7 **绕过路径**全覆盖、`allowToolInPhase` + **`resolveToolEffect`** + policy 核心可观测；**Digest / 自动拆分** 继续后置（与 §12 MVP 清单一致）。
- **显式不做**（至里程碑前）：`needsSplit`、`confidence` 驱动编排、多 `WorkUnitInheritedState` 流水；§3.7 规则保留为 **后续规格**，避免与首版 enforcement 同时改状态空间。

### 11.15 并发工具与 phase 快照

- **现状**：`ToolExecutor` 可对 **并发安全**工具并行执行；编排器若在执行队列未排空时 **推进 `phase`**，可能出现 **入队时与执行时** 使用不同 phase 判定。
- **要求**：每个 tool call 在 **enqueue / `prepareExecution` 入口** 冻结 **`phaseSnapshot`（当前 `phase`）+ `phaseRunId`**，后续执行、拒绝、**ledger（§4.2）**、`PhaseToolTrace`（§3.4）**一律用快照**；**禁止**在执行体内部读取「实时 `phase`」做权限判定（除非产品明确允许且已证明无害）。

### 11.16 Transaction 生命周期（与 scoped diff / 恢复）

以下供实现与 **§11.9、§11.12** 对账；细节可按 kernel API 调整，但 **语义须**在代码中单一来源：

- **`prepare_edit` 成功**：设置或更新 **`activeTransactionId`**（当前 staging txn）；**尚未**进入「已应用」集合。
- **`apply_edit` 成功**：将该 txn id **写入 `sessionTransactionIds`（或等价会话列表）**，**清空**或更新 `activeTransactionId`（以「是否仍可有后续 patch」的产品规则为准）。
- **`rollback`**：
  - **Verify 失败 → Mutate**：是否允许 rollback **已 apply** txn 由产品定（默认：**允许**回滚 **本会话** apply，以便重试；须写 ledger）。
  - rollback 后：`activeTransactionId` / 列表与 **scoped diff** 参数必须 **同步**，避免出现「inspect 已撤销 txn」的灵异状态。
- **`transaction_inspect` / `diff`**：
  - **活跃 staging**：仅当 policy 允许时，可对 **`activeTransactionId`** 做 inspect（通常 Mutate/Verify 边界内需严格）。
  - **已 apply / 已 roll back**：**已 rollback** txn 是否仍可 inspect（只读审计）由产品定；默认 **允许只读历史审计** 或 **明确报错「txn 已失效」**，二选一的语义须一致且单测覆盖。

---

## 12 首版 MVP 验收清单（建议门禁）

在 **`orchestratorMode=on`**、**单 WorkUnit** 前提下，里程碑一可满足下列项即视为 **MVP 可合并**（顺序无关，除依赖项外）：

| # | 验收项 | 说明 |
|---|--------|------|
| 0 | **`orchestratorMode` 回归** | **`off`**：现有 Solo **无 phase 拦截**、无行为回归；**`on`**：`allowToolInPhase` **生效**（§1.7、§11.1） |
| 1 | **单 WorkUnit** | 不启 `needsSplit`/confidence 编排（§6、§11.14） |
| 2 | **中央 phase enforcement** | **`resolveToolEffect` → `allowToolInPhase` → prepare** 硬拒绝非法调用（§4.1） |
| 3 | **`resolveToolEffect` 覆盖** | **`diff` scope**、**`validate` staged vs 任意 paths**、**`memory` 读/写**（§4.1） |
| 4 | **并发 phase 快照** | 并行 tool call **ledger/判定用 enqueue 时 `phaseSnapshot`**（§11.15） |
| 5 | **transaction 生命周期** | `activeTransactionId` / `sessionTransactionIds` / rollback / inspect 与 §11.16 一致 |
| 6 | **scoped diff** | 无 scope 的 diff **拒**（§11.12） |
| 7 | **禁 `run_batch`**（或 phase 白名单已证等价安全） | §11.2 |
| 8 | **禁非事务写** | 仅 prepare/apply/rollback（± preapply validate）（§11.4、§11.13） |
| 9 | **Replay 审计** | Replay **不污染**模型 tool history；**ledger** 可重建轨迹（§2.2、§4.2、§5） |
| 10 | **错误映射** | `BASE_REVISION_MISMATCH` 等 → 表驱动语义（§11.11） |
| 11 | **绕过测试** | §11.7 全表（含 `orchestratorMode`、并发、memory 写） |

**MVP 核心集（建议冻结，勿与首波并行扩面）**：**`orchestratorMode` + `OrchestratorRuntimeState` + `resolveToolEffect` + `allowToolInPhase` + policy 核心 + `OrchestrationTraceLedger` + scoped diff + 禁 batch/非事务写 + 错误映射 + phase 快照 + §11.16 + 上表测试**。**与 §9 步骤 11 对齐**：MVP **只要求** Replay **走 policy 核心 + ledger、不污染模型 tool history**（§12 项 9）；**可有** EvidenceOp **极简回路**支撑验票——**不等于** specs 中 §5 **完整 `EvidenceReplayRunner` 产品化**（`expectedFact`/partial、DiscoveryOutcome 编排等）。**完整 Runner 产品化**与 **CodingSolutionDigest**、多 WorkUnit、**`needsSplit`** 同为 **后置**（§9 步骤 13–14）。

---

**v3.3 优势（MVP 冻结版）**：在 v3.2 上固定 **权限裁决唯一入口、并发语义、事务生命周期、memory 细分与 off 模式回归**，并把 **扩面工作** 明确后置，便于按清单开工。

**v3.2 及更早版本**奠定的基础：args 级效应、Replay 与 history 分离、启用闸门、可恢复状态机、**ledger**、外部编辑。

**迭代约定**：新功能以 **§12 清单与 MVP 核心集** 为合同基准；未纳入清单的扩面单独立项，避免与首波混跑。
