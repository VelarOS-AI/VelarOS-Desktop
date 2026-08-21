---
name: 多 Agent 工作流编写
description: 当你要用 agent:run_workflow 写声明式多 Agent 编排——固定 fan-out、无栅栏流水线、有界多轮收敛，或在代码侧做多数票/过滤/去重收敛结果时使用：讲清六个 operation 的 DSL、step 之间怎么引用、收敛与投票怎么配、上限被钳到哪里。
argument-hint: 要编排的任务（例如「三个 reviewer 独立复核后投票」「逐个候选方案跑同一条流水线」）
spaces: [system, project, browser, game]
version: 1.0.0
---

# 多 Agent 工作流编写（agent:run_workflow）

## 什么时候用它，什么时候别用

Workflow 是**声明式、有界的控制流**：你把结构写死，代码侧执行并收敛结果。它的价值只有一个——
**确定性**。需要固定 fan-out、需要代码侧投票/去重/过滤、需要有界多轮收敛时，它比让模型
「自己想着办」稳得多。

不要用它的三种情况：

- **简单或单步任务**——直接做，或派一个 `agent:dispatch` 更快。建一整个 workflow 是净亏。
- **当通用脚本**——`operation` 没有 fs、网络、process、`require`/`import`，也不能执行任意代码。
  它只是有界纯函数归约器。
- **绕权限**——Workflow 走同一套边界：不能派孙 Agent，不能绕过 Project 权限、工具分类或写租约。

> 只是想并行派几个独立子任务、不需要代码侧归约？用 `agent:dispatch`，读技能
> `sub-agent-orchestration`。

## 骨架

```json
{
  "name": "Independent review vote",
  "max_concurrency": 3,
  "max_agents": 3,
  "steps": [ /* 顺序执行，最多 12 步 */ ]
}
```

`steps` **按数组顺序执行**。归约类 step 的 `source.step_id` **只能引用更早的 step**——
不能向前引用，没有循环回边。

`operation` 可以省略：能从字段唯一推断出来时会自动补（有 `calls` → `parallel`；
有 `items`+`stages` → `pipeline`；有 `seed`+`call`+`convergence` → `repeat`；
有 `predicate` → `filter`；有 `key_paths` → `dedupe`；有 `vote_path` → `majority_vote`）。
推不出来会报错并列出可用值，照着补一个 `operation` 即可。

## 六个 operation

### Agent 类：`parallel` / `pipeline` / `repeat`

这三类会真的派子 Agent。**每个 agent call 必须给 `output_schema`**——最终只接受符合 schema
的 JSON，修复失败算该节点失败。

| 字段 | 说明 |
| --- | --- |
| `id` | call 的稳定 id |
| `prompt` | 20–12000 字符。子 Agent 在独立上下文里跑，prompt 必须自洽 |
| `output_schema` | **必填**，有界 JSON Schema，必须是 object。不支持 `$ref`、组合 schema、`pattern`、可执行扩展 |
| `agent_name` | 英文代号名（字母与空格/连字符，不带数字） |
| `subagent_type` | 缺省 `general` |
| `tool_scope` | 缺省 `type_default`；`custom` 时必须给至少一个 `tool_categories` |
| `readonly` | **缺省 `true`**——只有确需写入的节点才设 `false` |
| `effort` / `model` / `route_category` | 按需覆盖 |

**`parallel`** —— 栅栏。`calls`（1–8 个）全部跑完才进入下一步。
`failure_policy` 缺省 `collect`（保留失败项、等其它已启动项跑完），`fail_fast` 则遇错即止。

```json
{
  "id": "reviews",
  "operation": "parallel",
  "calls": [
    { "id": "r1", "agent_name": "Atlas", "prompt": "…", "readonly": true, "output_schema": { "type": "object", "properties": { "verdict": { "type": "string", "enum": ["approve", "reject"] }, "reason": { "type": "string", "maxLength": 500 } }, "required": ["verdict", "reason"], "additionalProperties": false } }
  ]
}
```

**`pipeline`** —— **不是**栅栏。每个 `items` 里的 item **独立**穿过全部 `stages`，
不为不同 item 之间建 stage 间栅栏。item 与 stage 各最多 8 个。
`failure_policy` 缺省 `collect`：单个 item 失败不阻塞其它流水线。

**`repeat`** —— 有界多轮收敛。必须给 `convergence`，`max_rounds` 缺省 3、钳到 1–6。

`convergence` 三种：

- `no_new_items`：按 `items_path` 取集合、按 `key_path` 取键，连续 `patience` 轮（缺省 1，钳 1–3）
  没有新键就停。
- `count_at_least`：`path` 指向的计数达到 `count` 就停。
- `predicate`：`predicate` 为真就停。

### 归约类：`filter` / `dedupe` / `majority_vote`

纯函数，**不派 Agent**，只吃更早 step 的输出。

`source` = `{ step_id, path }`，`path` 是路径数组（字符串键或数组下标，最多 8 段，缺省 `[]` 表根）。

**`filter`** —— 按 `predicate` 保留。`predicate` = `{ path, op, value? }`，
`op` ∈ `eq` / `neq` / `in` / `exists` / `gte` / `lte`。

**`dedupe`** —— 按 `key_paths`（1–4 组路径）去重。`keep` 缺省 `first`；
用 `highest_confidence` 时还要给 `confidence_path`。

**`majority_vote`** —— 投票。

- `vote_path`：投票值在哪。`parallel` 的输出项包含 `structured_output`，
  所以通常是 `["structured_output", "verdict"]`。
- `group_path`：按组分别投票（可选）。
- `quorum`：缺省 2，钳 1–8。
- `majority_threshold`：缺省 0.5，钳 0.5–1。

**缺 quorum、平票、或未达 threshold 一律返回 `inconclusive`——不会默认判通过。**
拿到 `inconclusive` 要么加一轮、要么自己裁决，别当成 approve。

## 上限与钳制

| 限额 | 值 |
| --- | --- |
| `steps` | 最多 12 |
| `max_concurrency` | 缺省 4，钳到 1–4 |
| `max_agents`（整次 workflow） | 缺省 8，钳到 1–8 |
| `repeat.max_rounds` | 缺省 3，钳到 1–6 |
| `calls` / `stages` / `items` | 各最多 8 |
| execution 级派发帽 | 32，workflow 里的每个 Agent 都计入 |

**钳制后的真实上限以结果里的 `effective_limits` 为准**——你写 `max_agents: 20` 不会报错，
会被钳到 8，然后按 8 跑。别照着自己写的数字去推断结果完整性。

## 读结果

结果回显 `effective_limits`、`agent_count`、每步状态和最终 `output`。

所有节点都经同一个 SubAgentDispatcher，因此并发信号量、派发计数、进展熔断、沙箱、取消、
模型路由和 UI worker 事件全部保留——workflow 不是旁路，它跟手工 dispatch 走同一条执行路。

动态的 `pipeline` / `repeat` 输入由宿主作为 `workflow_input` JSON 附件传入，
**不使用字符串模板**——别在 prompt 里写 `{{item}}` 之类的占位符。

## 完整例子：三人独立复核 + 多数票

```json
{
  "name": "Independent review vote",
  "max_concurrency": 3,
  "max_agents": 3,
  "steps": [
    {
      "id": "reviews",
      "operation": "parallel",
      "calls": [
        { "id": "review-1", "agent_name": "Atlas", "subagent_type": "review", "readonly": true,
          "prompt": "Independently inspect the current project change. Return a verdict and concise reason; do not modify files.",
          "output_schema": { "type": "object", "properties": { "verdict": { "type": "string", "enum": ["approve", "reject"] }, "reason": { "type": "string", "maxLength": 500 } }, "required": ["verdict", "reason"], "additionalProperties": false } },
        { "id": "review-2", "agent_name": "Beacon", "subagent_type": "review", "readonly": true, "prompt": "…", "output_schema": { "…": "同上" } },
        { "id": "review-3", "agent_name": "Cipher", "subagent_type": "review", "readonly": true, "prompt": "…", "output_schema": { "…": "同上" } }
      ]
    },
    {
      "id": "decision",
      "operation": "majority_vote",
      "source": { "step_id": "reviews" },
      "vote_path": ["structured_output", "verdict"],
      "quorum": 2
    }
  ]
}
```

三个 reviewer 拿到的是**同一份**任务、**各自独立**的上下文——这正是投票有意义的前提。
把它们写成互相引用的串行链，投票就退化成了三次复读。
