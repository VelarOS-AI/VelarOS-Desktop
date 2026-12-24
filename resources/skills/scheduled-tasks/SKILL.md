---
name: scheduled-tasks
description: 查看当前会话已绑定项目的定时任务，创建待试跑的草稿，或经用户确认暂停后续调度。
---

# 定时任务 / Scheduled tasks

从 `velaros:scheduled-tasks` 导入 `list`、`createDraft` 或 `pause`。用 `await list()` 查看当前会话项目的任务摘要。按返回的 `id` 区分同名任务。列表为空时，可请用户检查会话绑定的项目，或在桌面「定时任务」查看自己的全局任务。

用户要求创建项目任务时，用 `createDraft({projectRoot, name, prompt, schedule})`。使用会话已绑定的项目根和设备当地时间，例如 `schedule: {start: '2030-06-12T09:00', frequency: 'weekly'}`。宿主向用户展示项目、内容和时间以获得确认。保存后请用户在「定时任务」试跑并开启调度。

用户要求暂停某一项时，先列出匹配项，再调用 `pause({id})`。宿主显示目标并要求用户确认。暂停对之后的调度生效，当前已开始的运行会继续。仅在调用成功后报告结果。

Use `list()` for summaries of tasks belonging to projects bound to this conversation. Use the returned ID to distinguish tasks with the same name. Global tasks are available in the desktop Scheduled tasks page. To create a project draft, pass a bound project root, name, prompt, and local schedule to `createDraft`. After confirming the draft, the user can trial it and enable scheduling in Desktop. To pause future scheduling, call `pause({id})` for the selected task and wait for the host confirmation and result. An active run finishes normally.
