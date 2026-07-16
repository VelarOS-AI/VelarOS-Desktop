/**
 * 工作台路由页面；IDE surface 装配层在此组合，子模块在 `@/features/workbench`。
 */
import { type ReactElement } from 'react'

import { ChatProvider } from '@hooks/chat/runtime/hooks/useChat'
import { WorkbenchTourContinuationHost } from '@/features/onboarding/components/WorkbenchTourContinuationHost'
import {
  ProjectManager,
  StandaloneWorkbenchPagePresentation,
  useStandaloneWorkbenchPageModel,
  useWorkbenchProjectController,
  useWorkbenchProjectWindowActions,
  WorkbenchPageModelProvider,
} from '@/features/workbench'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'
import { CloudPlanFeatureGate } from '@/runtime/account/CloudPlanFeatureGate'

interface WorkbenchPageProps {
  standalone?: boolean
  lockedProjectId?: LooseOptional<string>
  lockedProjectRootPath?: LooseOptional<string>
  /** hook 发起的项目窗口：把 root 正式注册进项目工作区（非 transient）。 */
  registerLockedProject?: boolean
}

function WorkbenchPage({
  standalone = false,
  lockedProjectId = null,
  lockedProjectRootPath = null,
  registerLockedProject = false,
}: WorkbenchPageProps): ReactElement {
  const featureAccess = useCloudFeatureAccess()
  if (!featureAccess.resolved) return <></>
  if (!featureAccess.workbenchEditor) return <CloudPlanFeatureGate feature="workbenchEditor" />

  if (!standalone) return <WorkbenchProjectManagerRoute />

  return (
    <StandaloneWorkbenchPage
      lockedProjectId={lockedProjectId}
      lockedProjectRootPath={lockedProjectRootPath}
      registerLockedProject={registerLockedProject}
    />
  )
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
  lockedProjectRootPath = null,
  registerLockedProject = false,
}: Pick<
  WorkbenchPageProps,
  'lockedProjectId' | 'lockedProjectRootPath' | 'registerLockedProject'
>): ReactElement {
  return (
    <ChatProvider>
      <StandaloneWorkbenchPageContent
        lockedProjectId={lockedProjectId}
        lockedProjectRootPath={lockedProjectRootPath}
        registerLockedProject={registerLockedProject}
      />
    </ChatProvider>
  )
}

function StandaloneWorkbenchPageContent({
  lockedProjectId = null,
  lockedProjectRootPath = null,
  registerLockedProject = false,
}: Pick<
  WorkbenchPageProps,
  'lockedProjectId' | 'lockedProjectRootPath' | 'registerLockedProject'
>): ReactElement {
  const model = useStandaloneWorkbenchPageModel({
    lockedProjectId,
    lockedProjectRootPath,
    registerLockedProject,
  })

  return (
    <WorkbenchPageModelProvider model={model}>
      <StandaloneWorkbenchPagePresentation />
      {!!lockedProjectRootPath && (
        <WorkbenchTourContinuationHost projectRoot={lockedProjectRootPath} />
      )}
    </WorkbenchPageModelProvider>
  )
}
