/**
 * 工作台路由页面；IDE surface 装配层在此组合，子模块在 `@/features/workbench`。
 */
import { type ReactElement } from 'react'

import { ProjectManager } from '@/features/workbench/components/project/ProjectManager'
import { useStandaloneWorkbenchPageModel } from '@/features/workbench/hooks/useStandaloneWorkbenchPageModel'
import { useWorkbenchProjectController } from '@/features/workbench/hooks/useWorkbenchProjectController'
import { useWorkbenchProjectWindowActions } from '@/features/workbench/hooks/useWorkbenchProjectWindowActions'
import { StandaloneWorkbenchPagePresentation } from '@/features/workbench/StandaloneWorkbenchPagePresentation'
import { WorkbenchPageModelProvider } from '@/features/workbench/WorkbenchPageModelContext'

interface WorkbenchPageProps {
  standalone?: boolean
  lockedProjectId?: LooseOptional<string>
}

function WorkbenchPage({
  standalone = false,
  lockedProjectId = null,
}: WorkbenchPageProps): ReactElement {
  if (!standalone) {
    return <WorkbenchProjectManagerRoute />
  }

  return <StandaloneWorkbenchPage lockedProjectId={lockedProjectId} />
}

export default WorkbenchPage

function WorkbenchProjectManagerRoute(): ReactElement {
  const project = useWorkbenchProjectController()
  const { openProjectWindow } = useWorkbenchProjectWindowActions()

  async function addProjectFromManager(): Promise<void> {
    await project.addProject(openProjectWindow)
  }

  return (
    <ProjectManager
      projects={project.sortedProjects}
      isPicking={project.isPicking}
      onAddProject={() => void addProjectFromManager()}
      onOpenProject={(nextProject) => void openProjectWindow(nextProject)}
      onRemoveProject={project.removeProject}
    />
  )
}

function StandaloneWorkbenchPage({
  lockedProjectId = null,
}: Pick<WorkbenchPageProps, 'lockedProjectId'>): ReactElement {
  const model = useStandaloneWorkbenchPageModel(lockedProjectId)

  return (
    <WorkbenchPageModelProvider model={model}>
      <StandaloneWorkbenchPagePresentation />
    </WorkbenchPageModelProvider>
  )
}
