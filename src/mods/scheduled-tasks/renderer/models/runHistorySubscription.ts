import type { ScheduledTaskRun, ScheduledTasksChangedEvent } from '@velaros/ipc'

/** 运行历史与任务状态消费同一事件；迟到的旧查询不能覆盖新的终态。 */
export function subscribeScheduledTaskRunHistory(taskId: string, ports: {
  listRuns(taskId: string, limit: number): Promise<ScheduledTaskRun[]>
  subscribe(listener: (event: ScheduledTasksChangedEvent) => void): () => void
  onRuns(runs: ScheduledTaskRun[]): void
  onError(error: unknown): void
}): () => void {
  let active = true
  let requestSequence = 0
  const refresh = async (): Promise<void> => {
    const sequence = ++requestSequence
    try {
      const runs = await ports.listRuns(taskId, 10)
      if (active && sequence === requestSequence) ports.onRuns(runs)
    } catch (error) {
      if (active && sequence === requestSequence) ports.onError(error)
    }
  }
  const unsubscribe = ports.subscribe((event) => {
    if (event.taskIds.length === 0 || event.taskIds.includes(taskId)) void refresh()
  })
  void refresh()
  return () => { active = false; unsubscribe() }
}
