/**
 * 打开项目后的工作台外框（过渡形态）：项目标识 + 关闭项目返回起手页。
 *
 * IDE surface（编辑器 / 文件树 / Git / 终端 / 运行控制台）随 desktop features/workbench 的
 * 物理迁移批装入本框；kernel-protocol 客户端接入前产品端口仍是 stub，故本框只承载项目上下文
 * 与壳级动作——它是独立应用「起手页 ↔ 工作台」路由的工作台侧挂载点。
 */
import { type ReactElement } from 'react'
import { XIcon } from '@phosphor-icons/react'

import { Button, Empty, Text, Title } from '@velaros/ui'

import type { WorkbenchOpenedProject } from '../../../shared/projectHub'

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
        <Empty
          title="IDE surface 尚未装配"
          description="编辑器 / 文件树 / Git / 终端随 Workbench 产品件物理迁移批装入；kernel-protocol 客户端接入后本区域成为完整工作台。"
        />
      </main>
    </div>
  )
}
