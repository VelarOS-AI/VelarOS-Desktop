---
name: 子 Agent 派发编排
description: 当你打算用 agent:dispatch 把活分给子 Agent——并行探索多个目录/方案、跑长时后台任务、请独立 reviewer 复核、或续跑已有 worker 线程时使用：讲清什么时候值得派、prompt 怎么写才自洽、sync/async 怎么选、结果怎么收束。
argument-hint: 要分出去的子任务（例如「并行扫三个模块」「后台补测试」）
spaces: [system, project, browser]
version: 1.0.0
---

# 子 Agent 派发编排（agent:dispatch）

## 先回答一个问题：这活真的要派吗？

**默认不派。** 读一个文件、跑一条命令、改一处代码——自己直接做更快，派出去反而要多付一轮
上下文装配和结果回传。派发只在两种形状下划算：

1. **可并行**：几个子任务彼此独立、不需要实时共享中间状态（扫三个模块、比三种方案）。
2. **本身就长**：单条子任务自己就要很多步，塞进主线会把主上下文撑爆。

不该派的三类：

- 工具调不出来 → 用 `tooling:map` / `tooling:replace` 把工具换进来自己用，别拿子 Agent 绕过。
- 彼此要实时同步的串行任务 → 子 Agent 之间**不能**通信，串行链留在主线。
- 想绕过能力、权限或作用域边界 → 子 Agent 继承同一套边界，绕不过去，只会白花一轮。

> 需要**固定 fan-out + 代码侧归约**（多数票、去重、按 schema 过滤、有界多轮收敛）时，
> 用 `agent:run_workflow` 而不是手工派 N 个 dispatch——读技能 `workflow-authoring`。

## prompt 必须自洽

这是派发成败的**唯一**关键。子 Agent 在**独立上下文**里运行，看不到你的会话历史、
看不到你刚读过的文件、不知道用户说过什么。prompt 写不全，它只能猜。

一份合格的 prompt 有五块：

- **目标**：一句话说清要它交付什么。
- **已知事实**：你侦察到的结论、路径、约束——把它需要的背景直接抄进去。
- **范围边界**：动哪儿、不许动哪儿。
- **成功标准**：怎么算做完了。
- **输出长度**：要一段话还是要清单，别让它写论文。

**不要把「理解」外包出去。** 主 Agent 负责综合与收口，子 Agent 负责执行一段明确的活。
prompt 里写「你看看这个模块有什么问题」= 你会拿回一篇没法用的散文。

`description` 是给 UI 展示的短标签，不是 prompt 的替代品。

## 四种典型形状

### 同步只读探索（默认）

`mode` 省略即 `sync`：阻塞到子 Agent 完成、结果直接内联返回。主链路需要这个结果才能继续时用它。

```json
{
  "agent_name": "Scout",
  "subagent_type": "explore",
  "tool_scope": "type_default",
  "description": "Scan auth module",
  "prompt": "Read src/auth and summarize login flow, key files, and risks."
}
```

**sync 已经把结果给你了**——不要再调 `job:wait`，也不要因为「没立刻看到」就重派一次。

### 并行 fan-out

同一轮里多次调用 `agent:dispatch` 就是并行，系统自动限并发。给每个子 Agent 一个不同的
`agent_name`（英文代号、不带数字：`Atlas` / `Forge` / `Scout` / `Beacon`），
结果回来时会带名字前缀，别让两个同名 worker 的答案串台。

### 异步后台任务

```json
{
  "agent_name": "Builder",
  "subagent_type": "general",
  "tool_scope": "type_default",
  "mode": "async",
  "description": "Add tests for utils",
  "prompt": "Write unit tests for every exported function in src/util.js and run them."
}
```

`mode: "async"` 立即返回一个可等待的 job。**先去做不重叠的活**，之后用 `job:read_output` /
`job:wait` 主动收束。派完就忘 = 结果永远不会自己回来。

### 强制只读复核

`readonly: true` 让子 Agent 完全不能写。请人复核、请人审计、请人给第二意见时一律加上——
不加的话一个「顺手帮你修了」的 reviewer 会把你的改动搅乱。

```json
{
  "agent_name": "Reviewer",
  "subagent_type": "explore",
  "tool_scope": "type_default",
  "readonly": true,
  "description": "Review recent changes",
  "prompt": "Review the diff in src/ and list correctness risks; do not modify anything."
}
```

## 参数速查

| 参数 | 怎么选 |
| --- | --- |
| `subagent_type` | 必须来自运行时公开的类型表；类型决定默认工具面与只读策略 |
| `tool_scope` | `type_default`（跟类型）/ `inherit`（跟父）/ `custom`（自己填 `tool_categories`） |
| `effort` | `fast` / `balanced` / `deep`，省略即继承会话档。机械子任务压 `fast` 省钱提速，难题给 `deep` |
| `output_schema` | 要机器可读结果时给它；子 Agent 会被强制回符合 schema 的 JSON（不符自动重试），结果落在 `structured_output` |
| `thread_id` | 续跑已有 worker——它保留着之前读过的上下文。同一条工作线上的追问、补做、纠偏、修复后复验都用它（复验就续跑原来那个验证者）；已完成的线程在本会话里跨轮保留一段时间，过期再续跑会明确报错，这时才新派 |
| `interrupt` | 配合 `thread_id` 中断运行中的 worker |

## 收结果

回传是 summary 文本 + 结构化 `<subagent-result>` 块（含 `thread_id`、`status`、`artifacts`）。

- 失败或 `wind_down` 同样返回结构化结果——**不是空手而归**。读 `status`，
  然后要么用 `thread_id` 续跑纠偏，要么自己接手，不要盲目重派一个一样的。
- 结果里的 `resumable` / `retained_until` 说明这条线程还能不能续、能续到什么时候。
- **什么时候新派而不续跑**：要对某份产出做独立复核或第二意见（不要让产出者复核自己的产出）、
  原线程的上下文已经跑偏或过大、换了作用域、或者是无关的新任务。其余情况优先续跑。
- 声明了 `output_schema` 时直接读 `structured_output`，不要再去解析散文摘要。
- 多个子 Agent 的结果都回来后，**综合与收口是你的活**。别把几份摘要原样拼给用户。

## 硬边界

- **子 Agent 不能再派子 Agent。** 没有孙子层，别设计三层结构。
- 并发有上限（系统自动限流），单次执行的派发总数也有帽——想要确定性的 fan-out 结构，
  用 `agent:run_workflow`。
- 跨作用域派发不归这个工具管，那由能力包注册专用工具并注入端口。
