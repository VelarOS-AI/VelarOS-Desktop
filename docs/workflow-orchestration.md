# 多 Agent Workflow 编排

> 状态：Phase 0-3 已实现并完成定向真机验证；Phase 4 为后续增强。
> 目标：让主 Agent 用确定性控制流组织一级子 Agent，并对结构化结果执行
> `filter`、`dedupe`、多数票和有界循环；编排层不得获得新的执行权限。
>
> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构。

## 1. 设计结论

VelarOS Desktop 使用**声明式 Workflow IR + 原生 TypeScript 解释器**，不执行模型生成的
JavaScript、TypeScript 或其他通用代码。

模型通过 `agent:run_workflow` 提交有界数据结构。解释器只识别预定义 operation：

- `parallel`：并行栅栏，全部 item 完成后产出结果集。
- `pipeline`：每个 item 独立穿过多个 Agent stage，不在 stage 间建立跨 item 栅栏。
- `repeat`：有最大轮数和最大 Agent 数的多轮执行。
- `filter`：按受限字段路径和固定比较操作筛选。
- `dedupe`：按受限字段路径稳定去重。
- `majority_vote`：按 group/vote 字段计票，带 quorum 和保守平票语义。

Workflow 只负责编排。每个 Agent 节点仍走现有 `SubAgentDispatcher`，因此继续受 Project
空间准入、execution 级并发与派发总量、进展熔断、模型路由、写租约、sandbox、取消和
worker/background-job 事件治理。

## 2. 否决原沙箱 JS 路径

初稿建议把模型生成的 JS 放进 Node `vm`，并注入 `agent()` / `parallel()` / `pipeline()`。
此路径被否决，原因如下：

1. Node 官方明确说明 `node:vm` 不是安全机制，不应执行不受信任代码。冻结 global 或隐藏
   `require` 不能把同进程 V8 context 提升为安全边界。
2. Workflow 位于 Electron 主进程。逃逸后可直接继承 Desktop 的本地文件、网络、进程和
   Electron 权限，影响面远大于普通 renderer 脚本。
3. 现有 `HostExecutionSandbox` 只隔离临时 cwd 和生命周期，源码明确声明它不是
   OS/container 级安全边界，不能承载任意代码。
4. `isolated-vm` 等原生方案会增加跨平台二进制、Electron ABI、ASAR 解包、签名、公证和
   发布维护面；仍需额外设计网络、文件和资源配额。
5. 目标控制流都能由有限 IR 表达。为不需要通用代码的能力引入任意代码执行面，收益不足以
   覆盖风险。

如果以后证明确需通用语言，必须单独立项为受 OS sandbox 约束的外部 worker process；不得
回到 Electron 主进程 `vm`。

## 3. 当前能力基线

### 3.1 已有能力

- `SubAgentDispatcher.dispatch()` 是一级派发唯一权威入口。
- 并发信号量按 execution 隔离；默认并发 4，可由现有 advanced runtime 配置覆盖。
- `DefaultMaxSubAgentsPerExecution = 32` 是主 Agent 与 Workflow 共享的硬帽。
- 同 prompt 三次硬停、同目标多轮软提醒、20 分钟软收尾、80 turn 和 execution 墙钟兜底
  已在现有链路生效。
- `agent:dispatch` 已被子 Agent 工具面封禁；递归 `query()` 也被子上下文替换为拒绝实现。
- `CustomAgentFileStore` 提供文件式自定义 Agent，可作为 Workflow 节点的 `subagent_type`。
- `SubAgentResultBuilder` 已有稳定的文本 + `<subagent-result>` envelope。
- sync 和 async 子 Agent 都能投影 worker 事件；background-job manager 提供输出、等待和取消。

### 3.2 实施前缺口（现已补齐）

- `SubAgentTaskResult` 没有调用方约束的结构化值。
- QueryLoop 允许模型用自由文本结束，没有 schema 校验/修复闭环。
- 没有代码侧控制流和 reducer。
- 没有 Workflow run 的预算、步骤状态和聚合结果。

## 4. 架构

```text
agent:run_workflow tool
  -> AgentWorkflowCoordinator             apps/desktop/src/main/agent
      -> AgentWorkflowRuntime              packages/agent/src/workflow
          -> dispatch port
              -> SubAgentDispatcher        apps/desktop/src/main/agent
                  -> AgentRunner.query
                      -> QueryLoop
                          -> schema validate / repair
```

### 4.1 契约层

`packages/core/src/types/agentWorkflow.ts` 保存：

- Workflow IR 与 operation union。
- 有界 JSON Schema 类型。
- 字段路径、predicate、vote/repeat 契约。
- run、step、item 和 failure 结果。

工具 Zod schema 使用 `ForgivingSchema` 原语：数量钳制、缺省值回显、对象 strip。引用错误必须
回带可用 step id；不得猜测歧义引用，也不得退化成零参数工具。

### 4.2 解释器

`packages/agent/src/workflow/AgentWorkflowRuntime.ts` 是纯运行时：

- 不 import `node:fs`、`node:net`、`node:process`、`node:child_process`、Electron 或动态模块。
- 只消费已校验、深拷贝后的 JSON 数据和一个 `dispatch(call)` capability。
- 字段引用用 path segment 数组；不解析 JS、JSONPath、正则表达式或模板表达式。
- 下游 item 作为独立 JSON input 交给子 Agent，不拼进系统控制指令。
- 所有循环都有静态上限；所有集合有 item/byte 上限；父 abort 后停止排队。

### 4.3 Main bridge

`AgentWorkflowCoordinator` 把 interpreter dispatch port 连接到现有 Dispatcher。它负责：

- 生成 run id 和 Agent 名称。
- 把 workflow node 映射成 `SubAgentDispatchInput`，固定 `mode: 'sync'`。
- 解析现有 `<subagent-result>` envelope。
- 保留 Project 身份与 surface policy，不创建特权派发入口。
- 把 applied adjustments、步骤计数、失败和最终 reducer 结果编码回工具结果。

### 4.4 实现清单

直接复用：

- `SubAgentDispatcher` 的 execution 级并发信号量、32 次派发帽、进展熔断、路由、写租约、sandbox、
  worker 事件和 background-job 生命周期。
- `QueryLoop` 的自主工具循环、上下文治理、20 分钟软收尾、80 turn 兜底和父/worker abort。
- `CustomAgentFileStore` / custom agent registry 的文件式 Agent 类型解析。
- `SubAgentResultBuilder` 的既有 envelope，向后兼容地增加 `structured_output`。

新建：

- `packages/core/src/types/agentWorkflow.ts`：IR、结果和结构化输出契约。
- `packages/agent/src/sub-agent/StructuredOutput.ts`：有界 schema 编译、解析和修复提示。
- `packages/agent/src/workflow/AgentWorkflowRuntime.ts`：无宿主权限的纯 IR 解释器。
- `packages/agent/src/agent/runner/AgentWorkflowCoordinator.ts`：解释器到 Dispatcher 的唯一 bridge。
- `agent:run_workflow` 工具及 ForgivingSchema 参数面。

约束变化：

- `agent:run_workflow` 与 `agent:dispatch` 一起加入子 Agent 禁用名表，嵌套禁令只收紧不放宽。
- execution 级 32 Agent 上限不变；Workflow 节点全部经过 Dispatcher、计入同一计数。
- 新增的是 Workflow 内层收紧帽：最多 8 Agent、并发 4、repeat 6 轮；没有新成本确认门。
- 首版只在 Project 面开放，System、Browser、scheduled 和子 Agent 面隐藏。

## 5. 强制结构化输出

Workflow Agent call 可以声明一个有界 JSON Schema。首版支持：

- `object` / `array` / `string` / `number` / `integer` / `boolean` / `null`
- `properties` / `required` / `additionalProperties`
- `items` / `enum` / `const`
- 有界 `minLength` / `maxLength` / `minItems` / `maxItems` / `minimum` / `maximum`
- `description`

首版禁止 `$ref`、`$defs`、组合式 schema、正则 `pattern` 和可执行扩展。schema 的深度、字段数和
序列化字节都有硬上限。

执行流程：

1. Dispatcher 把 schema 和“最终只交付 JSON”契约加入子任务指令。
2. QueryLoop 正常允许子 Agent 使用工具。
3. 模型尝试无工具结束时，解析裸 JSON 或单个 Markdown JSON fence。
4. 使用 Zod `fromJSONSchema` 编译并 `safeParse`。
5. 失败时把最多三条精确问题作为内部 follow-up 回灌同一子线程。
6. 有限次修复后仍失败则整个 Agent node 失败，不把无效文本交给 reducer。
7. 成功值写入 `SubAgentTaskResult.structured_output`；无 schema 的既有派发行为不变。

## 6. IR 语义

### 6.1 Agent call

每个 call 指定静态任务、Agent 类型、只读/模型/工具范围和可选 output schema。pipeline/repeat
产生的动态 item 通过 `workflow_input` JSON 附件传递。

### 6.2 parallel

对 calls 建栅栏。结果保持输入顺序，单项失败保留结构化 failure，不用 `null` 丢失原因。
默认 failure policy 为 `collect`；只有显式 `fail_fast` 才停止继续排队。

### 6.3 pipeline

实现为对每个 item 启动一条独立 async 链：

```ts
await Promise.all(items.map(async item => {
  let current = item
  for (const stage of stages) current = await dispatch(stage, current)
  return current
}))
```

调度窗口限制在 Workflow `max_concurrency` 内，Dispatcher 的 execution semaphore 仍是最终权威。
某 item 失败只终止该 item 的后续 stage；其它 item 继续。

### 6.4 repeat

`repeat` 必须带 seed、body Agent call、`max_rounds` 和终止条件。支持：

- `no_new_items`：按 key path 连续 N 轮没有新 key。
- `count_at_least`：结果数量达到目标。
- `predicate`：对上一轮聚合结果执行受限 predicate。

任意时刻先达到 run 的 Agent 总帽即返回 `budget_exhausted`，不得静默截断或继续派发。

### 6.5 reducers

- `filter`：`eq` / `neq` / `in` / `exists` / `gte` / `lte`。
- `dedupe`：按一个或多个 path 构造稳定 key；默认保留首项，可选保留指定 confidence path 最大项。
- `majority_vote`：先按 group path 分组，再统计 vote path；失败 Agent 视为 abstain。有效票不足
  quorum、最高票并列或多数未达到阈值时返回 `inconclusive`，不会默认判通过。

## 7. 安全、空间与预算

- `agent:run_workflow` 的 role 为 `control`，加入 `SubAgentBlockedToolNames`。
- 只有已经安装 `dispatchSubAgent` 且当前 space 为 Project 的主 Agent 可用；System/Browser 不扩权。
- Workflow 不拥有 fs、网络、process、require/import、Electron、命令执行或工具注册能力。
- 子 Agent 真正能做什么仍由其类型、tool scope、父 context 和现有权限策略决定。
- execution 级 32 Agent 硬帽不变，Workflow 调用计入同一计数。
- 首版单 Workflow 最多 8 Agent、最大并发 4、最大 6 轮；参数只可向下收紧。
- 首版不新增成本确认门。提高单 Workflow 或 execution 帽必须另做产品裁决。
- 不自动落盘模型计划。tool history 已保存 IR；resume/journal 后续只写应用内部受控 store。

## 8. 分阶段实施与验证

### Phase 0：设计成交稿

- 重写本文并更新 `docs/readme.md`。
- 不改变 agent 链路，无需 friction。

### Phase 1：结构化结果

- 有界 schema、QueryLoop 校验/修复、result envelope。
- `bun run check`
- `bun run agent-lab run --suite friction`

### Phase 2：对抗验证 MVP

- Workflow tool、Coordinator、parallel 和 majority vote。
- 在现有 project 连续旅程增加一轮：同一会话 fan-out 多个独立 reviewer，强制 schema 输出，
  由 runtime 计票收敛。
- `bun run check`
- `bun run agent-lab run --suite friction`

### Phase 3：完整控制流

- 无栅栏 pipeline、bounded repeat、filter、dedupe。
- 同一 project 旅程继续覆盖，不建立散装单案例或新 tests 目录。
- `bun run check`
- `bun run agent-lab run --suite friction`

### Phase 4：可观测性与恢复（后续增强）

- Workflow aggregate progress card。
- 受控 journal/resume。
- 不阻塞 Phase 0-3 的确定性控制流交付。

## 9. 2026-07-19 摩擦电池审计与根治记录

实现过程中先跑了一次完整 `friction` 基线，之后按裁定不重复整套电池，只对修复后的
Workflow 轮次做定向真机回归。

### 9.1 完整基线发现

- Project：`journey-project-1784414558670`，10/11。J4 在没有新工具调用的情况下直接收到
  `Forbidden`；同一旅程的 J6 普通并行派发已跑通。该项归因为模型/provider 瞬态拒绝，忽略
  原因是没有产品工具失败、没有可复现的本地策略拒绝，且后续轮次正常；原始 run 保留用于审计。
- System：`journey-system-1784415586455`，11/12，且有 3 个重复的 missing-file 工具失败。
  根因一是脚本把累积 debug snapshot 当成单轮增量，重复计算工具数和失败；根因二是 S7 明知
  文件缺失仍要求直接读取，与“全程零工具失败”门自相矛盾。已统一改为 snapshot diff，并将
  S7 改为先列目录再决定是否读取。
- Browser：`marathon-browser-1784415969587`，4/7。根因是 `waitIdle` 没有兑现“等待新转录”的
  契约，导致复用上一轮答案；工具数同样误用了累积 snapshot；B6 又把 Browser artifact 与
  host 绝对路径混为一谈。已增加 assistant transcript marker、前后 snapshot diff，并把 B6
  地面真值限定为当前 Browser session artifact。
- 三条旅程原先只在工具失败时返回非零，即使地面真值失败也可能进程成功。现已统一为
  “任一地面真值失败或任一工具失败均返回非零”，避免假绿。

这些是电池基础设施的同类根因修复，不是为某个 case 特判。未重跑完整电池，遵守“找到根因后
只做针对性回归”的要求。

### 9.2 Workflow 定向运行

- `journey-project-1784417502675` 最初表面通过，但审计工具原始结果发现 `group_path` 缺省值
  被 schema 物化为 `[]`，runtime 把空数组误当成有效分组路径，实际 decision 为
  `inconclusive`。该 run 不作为通过证据。
- 根治方式：只有非空 `group_path` 才启用分组；纯 IR 构建期 smoke 必须先经过真实工具 schema；
  J6b 地面真值直接解析 Workflow tool result 的 `status / winner / total_votes`，不信主 Agent 自述。
- `journey-project-1784417886878` 未触发 Workflow，最终答复是连接中断；这是模型/provider
  瞬态问题，记录后忽略，不作为实现失败或成功证据。
- `journey-project-1784417988933` 真正 fan-out 3 个 reviewer，其中 2 个 schema 输出为
  `approve`，1 个以 `terminated` 失败；quorum=3 因而正确返回 `inconclusive`。这个 run 证明
  reducer 的保守语义，但不作为 MVP 成功证据。
- `journey-project-1784418193657` 真机通过：3 个 reviewer 全部产生合法结构化输出，代码侧
  decision 为 `decided`，winner=`approve`，total_votes=3，工具失败 0。
- `journey-project-1784418581531` 在 QueryTurn 恢复修复加载后定向回归，两个 reviewer 结构化
  输出有效，第三个由 provider 返回 `Forbidden`，代码侧保持 `inconclusive`，工具失败 0。
  该项按模型/provider 瞬态记录并忽略；不降低 quorum、不把部分票伪装成通过，也不为碰运气
  重跑整个电池。

### 9.3 子 Agent 过早 `terminated` 的根因

预算没有被缩短，也没有本地代码杀掉 reviewer：

- 单子 Agent 时间是 20 分钟**软收尾**，不会硬杀；步数在 78 turn 注入收尾，80 turn 强制带
  进度返回；普通 execution 墙钟硬兜底仍是 4 小时（goal 为 24 小时）。
- 父/worker AbortSignal 触发时，链路会生成 `EXECUTION_ABORTED` 并把 worker 标为 `aborted`。
  事故结果却是 `failed: terminated`，同时父 Workflow 继续完成其它 reviewer 和投票。
- 底层错误是 Undici `UND_ERR_SOCKET`，cause 为 `other side closed`。连接在子 Agent 已输出部分
  文本后断开；通用重试器为防止重复 UI delta/工具副作用会拒绝原样重放。主 Agent 的
  `StreamTurn` 已有“保存部分输出后请求续写”，但子 Agent 使用的 `QueryTurn` 缺失同等恢复，
  所以远未触及时间预算也会直接失败。

修复位于 `QueryTurn`：对瞬态连接错误保存已接收的纯文本，向同一 history 注入一次有界续写，
并把两段文本重新拼成该轮完整输出。若已接受完整 tool call，则仍禁止自动重放，因为工具可能
已经产生副作用；父/worker abort 也绝不恢复。provider 远端断连本身属于外部模型问题，忽略理由
是它不是本地预算或取消信号；产品侧负责在安全边界内恢复一次，耗尽后继续如实失败。

### 9.4 最终验证证据

- `PATH="$PWD/node_modules/.bin:$PATH" bun run check`：通过；architecture 0 error，scripts、
  migrations、schema/security contract、全仓 lint、Node/Web typecheck 全绿。
- `bun tools/agent-lab/inspect.mjs --session journey-project-1784418193657`（当时的入口，练习场
  已于 2026-08-01 重做，异常扫描现由包内 detector + `desktop-storage-integrity` 判据承担）：
  `fail=0 warn=0 info=0`。
- 没有再次运行完整 friction 电池；这是对“不要重新跑整个电池”的遵守。完整基线失败和忽略原因
  已在 9.1 记录，Workflow MVP 的成功真机证据是 9.2 的定向连续旅程。

### 9.5 稳定性回归锁

Workflow 真机回归继续放在同一条 Project 连续旅程，不增加 `tests/` 单测或散装 probe：

- `J6b-workflow-vote` 是严格路径：3 个 reviewer 必须都完成、都产生 schema 合法对象，
  `majority_vote(quorum=3)` 必须以 3 票 `approve` 收敛。
- `J6c-workflow-resilience` 紧接同一会话执行降级路径：仍真实 fan-out 3 个 reviewer，
  `failure_policy=collect` 且 `quorum=2`。允许至多 1 个被明确识别为外部模型/provider 瞬态的
  reviewer 失败，但其余至少 2 份 schema 合法票必须让 reducer 真实 `decided`；任意本地失败、
  未知失败或未达 quorum 仍然门红。
- 地面真值直接解析 `agent:run_workflow` 原始 tool result，核对 run 状态、agent 数、parallel
  输出数、完成/失败数、结构化输出数、票值、quorum、group 数和最终 decision，不依赖主 Agent
  的自然语言汇报。
- `--segment workflow-stability` 在一个新建 Project 会话里连续运行上述两轮；每次 report 都把
  已识别的外部异常写入 `modelIssues`，同时保留原始失败摘要和“为何可忽略”的理由。
- 当时的 `check:schemas` 另用纯 IR fake dispatch 确定性制造第 3 个 reviewer 失败，锁定
  `failure_policy=collect` 下 parallel=`partial`、run=`partial`，但两份合法票仍让
  `majority_vote(quorum=2)` 返回 `decided/approve`；不依赖真实 provider 随机断连来覆盖降级分支。
  **该门已随 `check:schemas` 整链在本仓退役（2026-07-24 B2），降级分支目前只由真机旅程覆盖。**

定向实跑记录：

- `journey-project-1784419372257`：J6b 严格路径通过，3/3 reviewer、3/3 schema、
  `winner=approve`、`votes=3/3`、工具错误 0；紧接的 J6c 在主 Agent 尚未产生任何新工具调用前
  收到 provider 的“连接中断”，因此门正确为红。忽略理由：这是外部模型/provider 瞬态，既无
  本地工具失败也无 Workflow run，不能作为产品失败或通过证据；不重跑已经通过的 J6b。
- 该失败同时暴露电池会从累计会话历史读到上一轮 Workflow 结果。根治为按
  `workflow_run_id` 对前后 debug snapshot 做增量，只允许本轮新 run 进入审计；主 Agent 在调用
  Workflow 前发生的已识别 provider 异常也写入 report `modelIssues`，但绝不计作产品通过。
- 只定向重跑失败轮 `journey-project-1784419699791`：J6c 通过，新的 Workflow 真实完成 3/3
  reviewer、3/3 schema，`winner=approve`、`votes=3/2`、工具错误 0；session inspect 为
  `fail=0 warn=0 info=0`。没有重跑 J6b、Project 全旅程或 friction 全电池。
- 稳定性锁改动后的 `check:scripts`、`check:migrations`、`check:schemas`、全仓 lint、Node/Web
  typecheck 均通过。总 `bun run check` 在 architecture 被并行开发新建且不属于本任务的
  `apps/desktop/src/renderer/src/components/shell/sidebar/sidebarSessionRunIndicatorStore.ts` 唯一 error
  （renderer 禁止 `globalThis.*`）挡住；该未跟踪文件未被本任务修改或带走。9.4 记录的完整
  check 全绿发生在该并行 WIP 出现之前。

## 10. 完成判据

- `agent:run_workflow` 在 Project 真机可用，子 Agent 不可见。
- fan-out 多 Agent → schema 合法对象 → 代码侧多数票，在真实 app 中跑通。
- parallel、pipeline、repeat、filter、dedupe、majority vote 语义全部实现。
- 32 execution 帽和一级嵌套禁令未被绕过。
- `bun run check` 全绿。
- Agent 链路回归证据必须留档；本次按后续裁定不重跑完整电池，以完整基线审计、根因修复、
  J6b 定向连续旅程和 session inspect 交付，所有模型/provider 例外均记录 run id 与忽略原因。
