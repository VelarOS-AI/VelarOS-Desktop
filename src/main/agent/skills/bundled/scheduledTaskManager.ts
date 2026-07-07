const scheduledTaskManagerSkillMarkdown = `---
name: 定时任务管理
description: 当用户想查看、更新、暂停、恢复、删除、立即运行已有定时任务，或查看定时任务运行历史和 transcript 时使用。
version: 1.0.0
---

# 定时任务管理

管理已经存在的 VelarOS 定时任务。创建新任务走创建定时任务 skill 和 propose_scheduled_task 确认卡；本 skill 只处理已有任务。

## 可用操作

- 查看任务列表：使用 list_scheduled_tasks。
- 查看运行历史：使用 get_scheduled_task_runs。
- 修改名称、提示词、时间、空间、模型或启停状态：使用 update_scheduled_task。
- 删除任务：使用 delete_scheduled_task，删除前确认用户明确意图。
- 立即运行：使用 run_scheduled_task_now，并在结果返回后总结状态。

## 操作规则

1. 涉及删除、停用、覆盖提示词时先确认目标任务，避免误操作。
2. 用户只描述任务名称时，先列出候选并让用户确认。
3. 更新时间规则时使用具体日期、时间和时区；不要只说“明天”“下周”。
4. 运行失败时查看最近运行记录和 transcript，再给出原因和下一步。

## 输出方式

管理操作完成后，说明任务名称、变更内容、下一次运行时间或最近运行状态。
`

export { scheduledTaskManagerSkillMarkdown }
