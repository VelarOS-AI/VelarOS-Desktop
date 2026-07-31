import type { MessageKey, TranslateParams } from '@/i18n'

import {
  defineShellActionContribution,
  defineShellDockContribution,
  type ShellActionContribution,
  type ShellDockContribution,
} from './shellContributionRegistry'

/**
 * 产品内置壳贡献 —— **经与 mod 贡献完全相同的注册出口注册**。
 *
 * 这是裁决 6「官方功能自食狗粮」在壳 UI 三轴上的验收线（蓝图 §10.6）：舞台四按钮的
 * 内联 JSX 常量（`ChatWorkspaceStageChrome` 的 `topBarControls`）与 Dock 的计算数组渲染路径
 * **已物理删除**，不留双脑——内置件没有专有代码路径，它只是先注册的那一批。
 *
 * 为什么内置件的 `command` 是 `builtin-callback` 而不是四条声明式意图之一：「展开舞台 / 切换
 * 文件树」是**壳内部的 UI 状态**，不是可对外冻结的语义。给它硬造一条意图，等于把壳的内部形状
 * 变成生态契约，壳每次布局重构都要为它做兼容——正是裁决 1 反对的 Eclipse 式路线。
 * 回调位限 `source === null`，注册表索引会拦住任何 mod 的越权（见 registry 校验④）。
 *
 * 本文件零 JSX：图标只写 `iconId`（bundled 图标注册表词条），与 mod 声明的字段完全同构。
 */

type Translate = (key: MessageKey, params?: TranslateParams) => string

export interface WorkspaceStageActionContributionsInput {
  t: Translate
  isWorkspaceStageExpanded: boolean
  isWorkspaceStageOpen: boolean
  isWorkspaceStageFilePanelOpen: boolean
  hasWorkspaceStage: boolean
  debugOpen: boolean
  /** 宿主是否给了调试面板开关（没给就不注册这条，而不是注册一个点了没反应的按钮）。 */
  canToggleDebugPane: boolean
  onToggleWorkspaceStageExpanded: () => void
  onToggleWorkspaceStageFilePanel: () => void
  onToggleWorkspaceStageOpen: () => void
  onToggleDebugPane: () => void
}

/** 舞台四按钮的注册项 id（探针与 W2/W3 的槽位清单据此引用，不许手抄字符串）。 */
export const WorkspaceStageActionContributionIds = {
  stageExpand: 'builtin.action.workspace-stage-expand',
  fileTree: 'builtin.action.workspace-stage-file-tree',
  stageVisibility: 'builtin.action.workspace-stage-visibility',
  debugPane: 'builtin.action.debug-pane',
} as const

/**
 * 舞台四按钮（展开 / 文件树 / 显隐 / 调试）→ `ui.actions` 注册项。
 *
 * 可见性用闭集条件 `when` 表达既有的内联合取（蓝图 §10.6 原文）：
 *  - 展开、文件树：`stageVisible && stageOpen`（文件树再加 `hasProjectStage`）；
 *  - 显隐：恒在，无舞台时 `disabled`（保持原行为：按钮在，但点不动）；
 *  - 调试：`debugFeatures`。
 *
 * 每次渲染重新计算：图标 / 文案随状态翻转（展开↔还原、显示↔隐藏）本来就是每帧的事，
 * 注册项是**当前这一帧的声明**，不是一份长期存活的对象——这与 mod 的静态声明不冲突，
 * 因为注册表只关心形状。
 */
export function buildWorkspaceStageActionContributions({
  t,
  isWorkspaceStageExpanded,
  isWorkspaceStageOpen,
  isWorkspaceStageFilePanelOpen,
  hasWorkspaceStage,
  debugOpen,
  canToggleDebugPane,
  onToggleWorkspaceStageExpanded,
  onToggleWorkspaceStageFilePanel,
  onToggleWorkspaceStageOpen,
  onToggleDebugPane,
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
      command: { kind: 'builtin-callback', run: onToggleWorkspaceStageExpanded },
    }),
    defineShellActionContribution({
      id: WorkspaceStageActionContributionIds.fileTree,
      order: 20,
      iconId: 'file-tree',
      tooltip: t('codeViewer.toggleFileTree'),
      active: isWorkspaceStageFilePanelOpen,
      when: { stageVisible: true, stageOpen: true, hasProjectStage: true },
      command: { kind: 'builtin-callback', run: onToggleWorkspaceStageFilePanel },
    }),
  ]

  // 没有任何舞台可开时**整格不渲染**，而不是渲染一个恒 disabled 的按钮。
  // 真机在外部引擎空间实锤过：那里 Velar 侧一个舞台都没有，顶栏却挂着两个永远点不动的图标
  // ——用户读到的是「功能坏了」，实际是「这个空间没有这功能」。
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
        command: { kind: 'builtin-callback', run: onToggleWorkspaceStageOpen },
      })
    )
  }

  contributions.push(
    ...buildDebugPaneActionContribution({ t, debugOpen, canToggleDebugPane, onToggleDebugPane })
  )

  return contributions
}

interface DebugPaneActionContributionInput {
  t: Translate
  debugOpen: boolean
  /** 宿主是否给了调试面板开关（没给就不注册这条，而不是注册一个点了没反应的按钮）。 */
  canToggleDebugPane: boolean
  onToggleDebugPane: () => void
}

/**
 * 调试面板开关的注册项 —— **单独一格是因为不是只有工作区舞台需要它**。
 *
 * `chatDebugPanelOpen` 是应用级状态（跨会话、跨空间存活），而调试面板在每一种布局里都会独占侧区。
 * 游戏空间改走 `ChatGameStageSurface` 之后一度没有这条按钮：从别的空间带着「调试面板开着」切进
 * 游戏会话，侧区被调试面板占满、聊天整块不渲染，而面板本身是 `showCloseButton={false}`——用户
 * 既看不到聊天也关不掉面板，只能切走。所以这一格必须能被任何布局外壳复用，而不是抄第二份
 * （抄一份就会与图标/文案/`when` 分家）。
 */
export function buildDebugPaneActionContribution({
  t,
  debugOpen,
  canToggleDebugPane,
  onToggleDebugPane,
}: DebugPaneActionContributionInput): readonly ShellActionContribution[] {
  if (!canToggleDebugPane) return []
  return [
    defineShellActionContribution({
      id: WorkspaceStageActionContributionIds.debugPane,
      order: 40,
      iconId: 'debug-panel',
      tooltip: debugOpen ? t('debug.closePanel') : t('debug.openPanel'),
      active: debugOpen,
      when: { debugFeatures: true },
      command: { kind: 'builtin-callback', run: onToggleDebugPane },
    }),
  ]
}

export interface ChatSpaceDockContributionInput<TItem> {
  items: readonly TItem[]
  /** 每项的稳定身份（空间字面量）。 */
  getSpace: (item: TItem) => string
  getLabel: (item: TItem) => string
  getTooltip: (item: TItem) => string
  isActive: (item: TItem) => boolean
  isDisabled: (item: TItem) => boolean
  /** 壳自身的单元格渲染（T3 档：bundled-official 直接进渲染树，见 registry 的节点位规则）。 */
  renderCell: (item: TItem) => ReturnType<NonNullable<ShellDockContribution['render']>>
  onSelect: (item: TItem) => void
  /** 空间图标的 iconId（由 `shellContributionIcons` 的空间词条派生，不手抄）。 */
  getIconId: (space: string) => string
}

/** 空间切换器 Dock 项的注册 id 前缀。 */
export const ChatSpaceDockContributionIdPrefix = 'builtin.dock.space.'

/**
 * 空间切换器 → `ui.dock` 注册项（蓝图 §10.6 第一行）。
 *
 * `resolveChatSpaceSwitcherItems()` 保留为**注册来源**（它算的是「当前会话有哪些空间、各自
 * 什么状态」，是产品语义），但**渲染侧只认注册表**：Dock 不再 `items.map(...)`，改遍历注册项。
 * 差别不在写法，在结构——mod 贡献的 Dock 项从此与官方空间项排在同一张有序表里。
 */
export function buildChatSpaceDockContributions<TItem>({
  items,
  getSpace,
  getLabel,
  getTooltip,
  isActive,
  isDisabled,
  renderCell,
  onSelect,
  getIconId,
}: ChatSpaceDockContributionInput<TItem>): readonly ShellDockContribution[] {
  return items.map((item, index) => {
    const space = getSpace(item)
    return defineShellDockContribution({
      id: `${ChatSpaceDockContributionIdPrefix}${space}`,
      // 空间顺序由来源函数决定（它按空间闭集算），order 只是把这个顺序写进注册表。
      order: (index + 1) * 10,
      iconId: getIconId(space),
      label: getLabel(item),
      tooltip: getTooltip(item),
      active: isActive(item),
      disabled: isDisabled(item),
      render: () => renderCell(item),
      command: { kind: 'builtin-callback', run: () => onSelect(item) },
    })
  })
}
