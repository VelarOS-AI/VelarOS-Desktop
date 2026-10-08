import { type TranslateParams } from '@/i18n/core/i18n.shared'
import { type MessageKey } from '@/i18n/messages/index'

import {
  defineShellActionContribution,
  defineShellDockContribution,
  type ShellActionContribution,
  type ShellDockContribution,
} from './shellContributionRegistry'

/**
 * 产品内置壳贡献：舞台按钮与空间切换器 Dock 都经注册表出口注册，渲染侧只认注册表。
 *
 * 本文件零 JSX：图标只写 `iconId`（图标词表词条）。
 */

type Translate = (key: MessageKey, params?: TranslateParams) => string

interface WorkspaceStageActionContributionsInput {
  t: Translate
  isWorkspaceStageExpanded: boolean
  isWorkspaceStageOpen: boolean
  isWorkspaceStageFilePanelOpen: boolean
  hasWorkspaceStage: boolean
  onToggleWorkspaceStageExpanded: () => void
  onToggleWorkspaceStageFilePanel: () => void
  onToggleWorkspaceStageOpen: () => void
}

/** 舞台三按钮的注册项 id。 */
const WorkspaceStageActionContributionIds = {
  stageExpand: 'builtin.action.workspace-stage-expand',
  fileTree: 'builtin.action.workspace-stage-file-tree',
  stageVisibility: 'builtin.action.workspace-stage-visibility',
} as const

/**
 * 舞台三按钮（展开 / 文件树 / 显隐）→ 按钮区注册项。
 *
 * 可见性用闭集条件 `when` 表达：
 *  - 展开、文件树：`stageVisible && stageOpen`（文件树再加 `hasProjectStage`）；
 *  - 显隐：恒在，无舞台时 `disabled`（保持原行为：按钮在，但点不动）。
 *
 * 调试面板开关**不在这里**：它是应用级状态、与舞台布局无关，现在收在顶栏右上角的
 * 「⋯」溢出菜单里（`ChatTopBarOverflowMenu`）——那一格由 App 直接持有，任何布局外壳都能用到，
 * 也就不再需要每种舞台各注册一份。
 *
 * 每次渲染重新计算：图标 / 文案随状态翻转（展开↔还原、显示↔隐藏）本来就是每帧的事，
 * 注册项是**当前这一帧的声明**，不是一份长期存活的对象。
 */
export function buildProjectStageActionContributions({
  t,
  isWorkspaceStageExpanded,
  isWorkspaceStageOpen,
  isWorkspaceStageFilePanelOpen,
  hasWorkspaceStage,
  onToggleWorkspaceStageExpanded,
  onToggleWorkspaceStageFilePanel,
  onToggleWorkspaceStageOpen,
}: WorkspaceStageActionContributionsInput): readonly ShellActionContribution[] {
  const contributions: ShellActionContribution[] = [
    defineShellActionContribution({
      id: WorkspaceStageActionContributionIds.stageExpand,
      order: 10,
      iconId: isWorkspaceStageExpanded ? 'stage-restore' : 'stage-expand',
      tooltip: isWorkspaceStageExpanded
        ? t('codeViewer.restoreWorkspaceStage')
        : t('codeViewer.expandWorkspaceStage'),
      active: isWorkspaceStageExpanded,
      when: { stageVisible: true, stageOpen: true },
      onSelect: onToggleWorkspaceStageExpanded,
    }),
    defineShellActionContribution({
      id: WorkspaceStageActionContributionIds.fileTree,
      order: 20,
      iconId: 'file-tree',
      tooltip: t('codeViewer.toggleFileTree'),
      active: isWorkspaceStageFilePanelOpen,
      when: { stageVisible: true, stageOpen: true, hasProjectStage: true },
      onSelect: onToggleWorkspaceStageFilePanel,
    }),
  ]

  // 没有任何舞台可开时**整格不渲染**，而不是渲染一个恒 disabled 的按钮：顶栏挂着永远点不动的图标，
  // 用户读到的是「功能坏了」，实际是「这个空间没有这功能」。
  if (hasWorkspaceStage) {
    contributions.push(
      defineShellActionContribution({
        id: WorkspaceStageActionContributionIds.stageVisibility,
        order: 30,
        iconId: 'side-panel',
        tooltip: isWorkspaceStageOpen
          ? t('codeViewer.hideWorkspaceStage')
          : t('codeViewer.showWorkspaceStage'),
        active: isWorkspaceStageOpen,
        onSelect: onToggleWorkspaceStageOpen,
      })
    )
  }

  return contributions
}

interface ChatSpaceDockContributionInput<TItem> {
  items: readonly TItem[]
  /** 每项的稳定身份（空间字面量）。 */
  getSpace: (item: TItem) => string
  /** 单元格渲染（带级联菜单，交互都在单元格内部）。 */
  renderCell: (item: TItem) => ReturnType<ShellDockContribution['render']>
}

/** 空间切换器 Dock 项的注册 id 前缀。 */
const ChatSpaceDockContributionIdPrefix = 'builtin.dock.space.'

/**
 * 空间切换器 → Dock 注册项。
 *
 * `resolveChatSpaceSwitcherItems()` 保留为**注册来源**（它算的是「当前会话有哪些空间、各自
 * 什么状态」，是产品语义）；渲染侧只认注册表，Dock 遍历注册项而不是 `items.map(...)`。
 */
export function buildChatSpaceDockContributions<TItem>({
  items,
  getSpace,
  renderCell,
}: ChatSpaceDockContributionInput<TItem>): readonly ShellDockContribution[] {
  return items.map((item, index) =>
    defineShellDockContribution({
      id: `${ChatSpaceDockContributionIdPrefix}${getSpace(item)}`,
      // 空间顺序由来源函数决定（它按空间闭集算），order 只是把这个顺序写进注册表。
      order: (index + 1) * 10,
      render: () => renderCell(item),
    })
  )
}
