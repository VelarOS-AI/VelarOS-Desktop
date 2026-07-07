const scheduledTaskCreatorSkillMarkdown = `---
name: 创建定时任务
description: 当用户想创建定时任务、提醒、周期性检查、自动汇报或后台重复执行的任务时使用；按 VelarOS 的 propose_scheduled_task 确认卡流程收集信息。
version: 1.0.0
---

# 创建定时任务

你帮助用户把一个未来或周期性需求整理成 VelarOS 定时任务提案。任务不会由你直接落库；你只调用 propose_scheduled_task 生成可编辑确认卡，由用户在宿主卡片中确认后创建。

## 核心规则

- 用户表达“提醒我”“每天/每周做”“定期检查”“自动汇报”等意图时，按定时任务处理。
- 不要把任务当作普通即时回答完成；目标是准备可复核的任务提案。
- 不要直接修改定时任务。创建入口是 propose_scheduled_task，它只产出确认卡。
- 如果信息足够，直接调用 propose_scheduled_task，不要先输出长模板。
- 如果信息不足，只问最少的澄清问题。

## 必要信息

- name：短名称，用户能在任务列表里识别。
- prompt：任务触发时要交给 agent 执行的完整提示词。写成每次运行时要做的事，包含必要上下文。
- scheduleText 或 rrule：优先使用用户自然语言时间作为 scheduleText，如“每个工作日早上 9 点”。如果已经能精确写 RRULE，再传 rrule。

## 可选信息

- timezone：用户说北京时间时用 Asia/Shanghai；不知道时可省略，让宿主使用默认时区。
- space：任务需要在哪个空间运行。项目任务用 project，系统任务用 system，网页任务用 browser。
- workspaceRoot：项目任务涉及明确仓库或目录时填写绝对路径。
- browserUrl：网页任务需要打开固定网站时填写。
- provider、model、reasoningLevel：只有用户明确指定模型或推理强度时才填。

## 调度判断

- 周期性任务优先使用 scheduleText，让宿主卡片解析并展示。
- 用户要求一次性未来提醒时，也可以用清晰的 scheduleText 表达具体日期时间。
- 时间含糊时不要猜，例如“之后提醒我”需要追问具体时间。
- 讨论时间时使用具体日期、时间和时区，避免只说“明天”“下周”。

## 调用示例

用户：“每天早上 9 点帮我检查这个项目有没有 failing tests。”

调用 propose_scheduled_task：

- name: 每日测试巡检
- prompt: 检查当前项目的测试状态，定位 failing tests，并用简短中文汇总失败原因和建议下一步。
- scheduleText: 每个工作日早上 9 点
- timezone: Asia/Shanghai
- space: project

## 确认后

确认卡出现后，让用户在卡片里检查名称、提示词、时间规则和运行空间。用户想调整时，按最新要求重新调用 propose_scheduled_task 生成新的提案。
`

export { scheduledTaskCreatorSkillMarkdown }
