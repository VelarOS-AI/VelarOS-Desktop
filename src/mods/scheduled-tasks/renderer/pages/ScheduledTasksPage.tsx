import type { ReactElement } from 'react'

import { ScheduledTasksPagePresentation, useScheduledTasksPageModel } from '../features/tasks'

export default function ScheduledTasksPage(): ReactElement {
  const model = useScheduledTasksPageModel()
  return <ScheduledTasksPagePresentation {...model} />
}
