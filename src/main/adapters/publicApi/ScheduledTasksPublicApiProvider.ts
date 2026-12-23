import type { ScheduledTask } from '@velaros/ipc'
import { z } from 'zod'
import { NoPublicApiBody, type PublicApiProvider } from './PublicApiCapabilities'

type PublicTask = Pick<ScheduledTask, 'id' | 'name' | 'enabled' | 'readiness' | 'nextAt'>
export interface PublicTaskAccess {
  list(): Promise<{ tasks: readonly PublicTask[] }>
  command(command: { action: 'pause'; id: string }, beforeApply: () => void): Promise<void>
  ownsTask(id: string): boolean
}
const TaskId = z.uuid()

export function scheduledTasksPublicApiProvider(tasks: PublicTaskAccess): PublicApiProvider {
  const resource = 'scheduled-tasks'
  return {
    owner: 'scheduled-tasks',
    resources: [
      {
        key: resource,
        label: { 'zh-CN': '计划任务', 'en-US': 'Scheduled tasks' },
        allowAll: true,
        matchesId: (id) => TaskId.safeParse(id).success,
        owns: (id) => tasks.ownsTask(id),
      },
    ],
    operations: [
      {
        scope: 'tasks:read',
        method: 'GET',
        path: '/v1/scheduled-tasks',
        resource,
        input: NoPublicApiBody,
        label: { 'zh-CN': '读取计划任务', 'en-US': 'Read tasks' },
        async handle() {
          const { tasks: entries } = await tasks.list()
          return (view) => ({
            tasks: entries
              .filter(({ id }) => view.allows(id))
              .map(({ id, name, enabled, readiness, nextAt }) => ({
                id,
                name,
                enabled,
                readiness,
                nextAt,
              })),
          })
        },
      },
      {
        scope: 'tasks:pause',
        method: 'POST',
        path: '/v1/scheduled-tasks/{id}/pause',
        resource,
        input: NoPublicApiBody,
        label: { 'zh-CN': '暂停计划任务', 'en-US': 'Pause tasks' },
        async handle({ resourceId, recheck }) {
          await tasks.command({ action: 'pause', id: resourceId! }, recheck)
        },
      },
    ],
  }
}
