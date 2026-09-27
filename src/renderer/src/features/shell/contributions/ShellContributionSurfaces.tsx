import type { ReactElement, ReactNode } from 'react'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'

import { renderShellContributionIcon } from './shellContributionIcons'
import type {
  ShellActionContribution,
  ShellContribution,
  ShellDockContribution,
  ShellSidePanelContribution,
} from './shellContributionRegistry'

/**
 * 三轴的渲染面 —— **注册表 → 屏幕**的唯一通道。
 *
 * 每个贡献各包一层错误边界：一个坏贡献只把自己降级为空，不把头部或侧栏拖成白屏。
 */

interface ShellContributionBoundaryProps {
  contribution: ShellContribution
  children: ReactNode
}

function ShellContributionBoundary({
  contribution,
  children,
}: ShellContributionBoundaryProps): ReactElement {
  return (
    <RenderErrorBoundary
      scope={`shell-contribution:${contribution.id}`}
      selfHeal={renderErrorSelfHealPort}
      resetKeys={[contribution]}
      fallback={() => null}
    >
      {children}
    </RenderErrorBoundary>
  )
}

interface ShellActionBarProps {
  contributions: readonly ShellActionContribution[]
  className?: string
  buttonClassName?: string
}

/** 右侧按钮区 —— 注册表直渲；样式类名由宿主传入，跟着宿主的 CSS module 走。 */
export function ShellActionBar({
  contributions,
  className,
  buttonClassName,
}: ShellActionBarProps): ReactElement {
  return (
    <div className={className}>
      {contributions.map((contribution) => (
        <ShellContributionBoundary key={contribution.id} contribution={contribution}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={buttonClassName}
            title={contribution.tooltip}
            label={contribution.tooltip}
            disabled={contribution.disabled}
            data-active={contribution.active}
            onClick={contribution.onSelect}
          >
            {renderShellContributionIcon(contribution.iconId)}
          </IconButton>
        </ShellContributionBoundary>
      ))}
    </div>
  )
}

/** Dock 单元格 —— **应用头部 Dock**（不是会话内的 `SessionStickyDock`）。 */
export function ShellDockContributionCell({
  contribution,
}: {
  contribution: ShellDockContribution
}): ReactElement {
  return (
    <ShellContributionBoundary contribution={contribution}>
      {contribution.render()}
    </ShellContributionBoundary>
  )
}

/** 右侧栏面板内容（worker 线程等）。 */
export function ShellSidePanelContent({
  contribution,
}: {
  contribution: ShellSidePanelContribution
}): ReactElement {
  return (
    <ShellContributionBoundary contribution={contribution}>
      {contribution.render()}
    </ShellContributionBoundary>
  )
}
