const parallelResearchSkillMarkdown = `---
name: 并行调研与收口
description: 需要对比多个方案、大范围摸底多个独立目录、或多来源交叉调研时使用。单一简单问题不要用。
version: 1.0.0
---

# 并行调研与收口

把可并行的大调研拆给子 agent，主线程只负责综合与裁决。

## 工作流程

1. 先把问题拆成 2-4 个互不依赖的子问题；拆不出独立子问题就自己做，不要为了并行而并行。
2. 每个子问题用 dispatch_agent 派发（explore/browser 类型，mode=async），prompt 必须自洽：目标、边界、期望输出长度一次写清，子 agent 看不到本会话上下文。
3. 用 wait_background_jobs 统一收束，read_background_job_output 逐个取结果。
4. 主线程综合：交叉印证矛盾点，标注每条结论来自哪个子 agent；不确定的结论标注为待验证，不要混进事实。

## 硬规则

- 并发不超过 4 个；子 agent 不能再派子 agent。
- 简单任务禁止派发——一次工具调用能答的问题直接做。
- 子 agent 返回互相矛盾时，优先自己核验原始来源，而不是少数服从多数。
`

export { parallelResearchSkillMarkdown }
