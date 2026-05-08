import { AppError } from '@shared/error'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

export function useWorkbenchProjectWindowActions(): {
  openProjectWindow: (project: WorkbenchProject) => Promise<void>
} {
  const { t } = useI18n()
  const message = useGlobalMessage()

  async function openProjectWindow(project: WorkbenchProject): Promise<void> {
    try {
      await window.api.openWorkbenchWindow({ projectId: project.id, projectName: project.name })
    } catch (error) {
      const appError = AppError.from(error)
      message.error({
        title: t('workbench.openProjectWindowFailed'),
        description: appError.message,
      })
    }
  }

  return {
    openProjectWindow,
  }
}
