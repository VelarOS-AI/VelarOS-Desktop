import type { ScheduledTaskRunStatus } from '@velaros/ipc'

/** 读取当前状态及历史运行器写入的终态别名，不把旧的终止记录投影成完成。 */
export function parseScheduledTaskRunStatus(raw: unknown): Nullable<ScheduledTaskRunStatus> {
  if (raw === 'succeeded') return 'success'
  if (raw === 'aborted') return 'skipped'
  return raw === 'running' || raw === 'success' || raw === 'failed' || raw === 'skipped' || raw === 'interrupted'
    ? raw : null
}
