import type { ReactElement } from 'react'

import { TasksPagePresentation, useTasksPageModel } from '../features/tasks'

export default function TasksPage(): ReactElement {
  const model = useTasksPageModel()
  return <TasksPagePresentation {...model} />
}
