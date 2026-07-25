import type {
  ScheduledTask,
  ScheduledTaskRun,
  ScheduledTaskUpdateInput,
} from '@velaros-ai/core/types'

/**
 * 工具管理已存在定时任务的最小 API。
 *
 * 只覆盖「管理」语义：列出、查看运行历史、更新/启停、删除、立即运行。
 * **创建**不在这里——新任务统一走通用能力里的 propose_scheduled_task 确认卡，
 * 由用户在卡片里确认后创建，避免模型直接落库。
 */
export interface ToolSchedulingApi {
  /** 列出全部定时任务。 */
  listTasks: () => ScheduledTask[]
  /** 按 id 读取单条任务；不存在时抛错。 */
  getTask: (id: string) => ScheduledTask
  /** 读取某任务近 limit 条运行历史（新→旧）。 */
  listRuns: (taskId: string, limit?: number) => ScheduledTaskRun[]
  /** 更新任务的名称/提示词/调度/启用态；未给字段保持不变。 */
  updateTask: (input: ScheduledTaskUpdateInput) => ScheduledTask
  /** 删除任务及其运行历史。 */
  deleteTask: (id: string) => void
  /** 立即触发一次（不改变既有调度节奏之外的语义）。 */
  runNow: (id: string) => Promise<ScheduledTaskRun>
}
