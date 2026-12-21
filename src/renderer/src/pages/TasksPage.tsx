/** 定时任务路由入口。 */
import type { ReactElement } from 'react'

import { ScheduledTasks } from '@/features/tasks/ScheduledTasks'

export default function TasksPage(): ReactElement {
  return <ScheduledTasks />
}
