import type { AgentSkillDefinition } from '@velaros-ai/agent'

export const ScheduledTasksSkillId = 'scheduled-task-automation' as const

const ScheduledTasksSkillMarkdown = `# 定时任务自动化

这个技能只在用户明确表达周期性、定点或重复执行意图时使用。一次性的即时请求不要改造成定时任务。

## 创建流程

1. 先确认任务要做什么、在哪个空间执行，以及触发规律。
2. 优先调用 \`schedule:propose\`，用 \`scheduleText\` 表达自然语言时间；只有确切掌握规则时才直接传 RRULE。
3. \`prompt\` 要写成触发时可以独立执行的完整用户请求。用户给出字面提示词时不得擅自改写。
4. 创建工具只生成确认卡；必须等待用户在卡片中复核并确认，不能把“已提议”描述成“已创建”。

## 管理流程

- 不知道任务 id 时先调用 \`schedule:list\`，不要猜测。
- 查看近期执行结果用 \`schedule:list_runs\`。
- 修改任务用 \`schedule:update\`；修改执行正文或其他高风险字段时遵守工具触发的确认门。
- 删除用 \`schedule:delete\`，立即执行用 \`schedule:run_now\`；两者都必须尊重用户确认结果。

## 无人值守边界

- 定时任务触发时不能等待用户现场输入，因此提示词必须可以独立完成或明确失败退出。
- 只选择宿主明确支持无人值守执行的 system、project 或 browser 空间。
- project 任务要给出准确的 workspaceRoot；browser 任务要给出有效的 http(s) browserUrl。
- 不要通过后续更新把已经确认的无害任务替换成更高风险的执行内容。
`

/**
 * manifest 声明身份与空间，binding 只交付技能正文和运行时元数据；ModSkillProvider 会用
 * manifest 重新盖章 id/source/scopes，避免 binding 自行扩大可见范围。
 */
export const ScheduledTasksSkillBinding = Object.freeze<AgentSkillDefinition>({
  id: ScheduledTasksSkillId,
  label: '定时任务自动化',
  description: '创建、复核和管理可无人值守执行的周期任务。',
  sourceKind: 'plugin',
  sourceId: ScheduledTasksSkillId,
  roleIds: [],
  priority: 70,
  userVisible: true,
  enabled: true,
  markdown: ScheduledTasksSkillMarkdown,
  skillKind: 'capability',
  autoInjectPromptFeatures: [],
  capabilityScopes: ['system', 'project', 'browser'],
})
