const longJobBackgroundSkillMarkdown = `---
name: 长任务后台化
description: 构建、批量转换、大文件处理、长时间下载等预计超过一两分钟的操作要执行时使用，避免阻塞对话。
version: 1.0.0
---

# 长任务后台化

预计耗时超过一两分钟的操作不要同步等待，后台化并保持对话可用。

## 工作流程

1. 先预判耗时：构建全量、批量转换上百文件、下载大文件都算长任务。
2. 长任务走后台：dispatch_agent(mode=async) 或后台运行命令，拿到 job 后立即告诉用户已启动与预计时长，然后继续处理用户的其他请求。
3. 读进度用 read_background_job_output，尽量带过滤条件只取关键行（错误、进度百分比、完成标志），不要全量输出刷进上下文。
4. 完成或失败用 send_system_notification 通知用户。
5. 用户催促时用 wait_background_jobs 收束；确认卡死再 cancel_background_job，并说明已尝试与失败原因。

## 硬规则

- 不要对同一个 job 高频轮询输出——间隔明显时间或等完成通知。
- 后台 job 的失败必须如实上报，不要静默重试超过一次。
`

export { longJobBackgroundSkillMarkdown }
