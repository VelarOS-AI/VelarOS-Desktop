/**
 * 打开项目后的工作台外框（过渡形态）：项目标识 + 关闭项目返回起手页。
 *
 * 舞台当前装配薄垂直切片（文件树 + 只读查看，产品端口链路已实通）；完整 IDE surface
 * （编辑器 / Git / 终端 / 运行控制台）随 surface 复活批装入本框——它是独立应用
 * 「起手页 ↔ 工作台」路由的工作台侧挂载点。
 */
import { type ReactElement } from 'react'
import { XIcon } from '@phosphor-icons/react'

import { Button, Text, Title } from '@velaros/ui'

import type { WorkbenchOpenedProject } from '../../../shared/projectHub'

import { WorkbenchFilesPane } from './WorkbenchFilesPane'

import './workspaceShell.css'

interface WorkbenchWorkspaceShellProps {
  project: WorkbenchOpenedProject
}

export function WorkbenchWorkspaceShell({ project }: WorkbenchWorkspaceShellProps): ReactElement {
  return (
    <div className="workbench-workspace-shell">
      <header className="workbench-workspace-shell__top-bar">
        <div className="workbench-workspace-shell__identity">
          <Title level={5}>{project.name}</Title>
          <Text tone="caption" truncate className="workbench-workspace-shell__path">
            {project.path}
          </Text>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void window.velarosWorkbenchProjectHub.closeProject()}
        >
          <XIcon size={14} />
          关闭项目
        </Button>
      </header>
      <main className="workbench-workspace-shell__stage">
        <WorkbenchFilesPane projectRoot={project.path} />
      </main>
    </div>
  )
}
