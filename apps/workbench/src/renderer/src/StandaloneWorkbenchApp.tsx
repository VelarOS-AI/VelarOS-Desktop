import { type ReactElement, useEffect, useState } from 'react'

import { WorkbenchProductRuntimeProvider } from '@velaros/workbench/composition'
import { WorkbenchLocalizationProvider } from '@velaros/workbench/i18n'

import { standaloneWorkbenchLocalization } from './host/standaloneWorkbenchLocalization'
import { standaloneWorkbenchProductRuntimeValue } from './host/standaloneWorkbenchProductRuntime'
import { useProjectHubState } from './projectHub/useProjectHubState'
import { NewProjectDialog } from './welcome/NewProjectDialog'
import { WorkbenchWelcomePage } from './welcome/WorkbenchWelcomePage'
import { WorkbenchWorkspaceShell } from './workspace/WorkbenchWorkspaceShell'

/**
 * 独立 Workbench 应用的产品壳：起手页 ↔ 工作台按项目状态切换。
 *
 * 无项目 = 起手页（新建 / 打开 / 最近项目）；打开项目 = 工作台外框（IDE surface 随
 * `packages/workbench` 产品件物理迁移批装入）。项目状态唯一权威在 main 侧项目枢纽，
 * 这里只投影；新建项目对话框挂在顶层，起手页按钮与应用菜单「新建项目…」共用。
 */
export function StandaloneWorkbenchApp(): ReactElement {
  const { state, ready } = useProjectHubState()
  const [newProjectDialogOpen, setNewProjectDialogOpen] = useState(false)

  useEffect(
    () =>
      window.velarosWorkbenchProjectHub.onMenuCommand((command) => {
        if (command === 'new-project') setNewProjectDialogOpen(true)
      }),
    []
  )

  if (!ready) return <></>

  return (
    <WorkbenchLocalizationProvider value={standaloneWorkbenchLocalization}>
      <WorkbenchProductRuntimeProvider value={standaloneWorkbenchProductRuntimeValue}>
        {state.currentProject ? (
          <WorkbenchWorkspaceShell project={state.currentProject} />
        ) : (
          <WorkbenchWelcomePage
            state={state}
            onNewProject={() => setNewProjectDialogOpen(true)}
          />
        )}
        <NewProjectDialog open={newProjectDialogOpen} onOpenChange={setNewProjectDialogOpen} />
      </WorkbenchProductRuntimeProvider>
    </WorkbenchLocalizationProvider>
  )
}
