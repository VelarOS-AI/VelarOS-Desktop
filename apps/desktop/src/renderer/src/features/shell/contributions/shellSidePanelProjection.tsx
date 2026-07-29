import type { CodeViewerAuxiliaryTab } from '@/features/codeViewer/codeViewerTypes'

import { renderShellContributionIcon } from './shellContributionIcons'
import type { ShellIntentPorts } from './shellContributionIntents'
import type { ShellSidePanelContribution } from './shellContributionRegistry'
import { ShellSidePanelContent } from './ShellContributionSurfaces'

/**
 * `ui.sidePanels` 注册项 → 右侧栏选项卡视图模型。
 *
 * 取代了 `buildChatWorkspaceStageAuxiliaryTabs()` 那个直接拼 `CodeViewerAuxiliaryTab[]` 的
 * 运行时数组（蓝图 §10.6 第三行）：辅助页签现在是**注册表的投影**，官方的 worker 线程 /
 * 技能预览与 mod 面板走同一条投影，不存在第二条造页签的路。
 *
 * 明确**不迁**：内容页签 `CodeViewerContentTab`（file / diff / preview）是查看器的**内核形状**，
 * 有判别联合和专属 pane，迁进注册表只会把类型安全换成字符串（10.6 原文）。
 * 自食狗粮不等于什么都塞进注册表。
 */

export interface ShellSidePanelProjectionContext {
  activePanelId: Nullable<string>
  onSelect: (panelId: string) => void
  onClose: (panelId: string) => void
  /** T1 面板里 `textButton` 的意图出口；缺席即所有意图 unavailable（fail-closed）。 */
  ports: ShellIntentPorts
}

export function projectShellSidePanelsToAuxiliaryTabs(
  contributions: readonly ShellSidePanelContribution[],
  context: ShellSidePanelProjectionContext
): CodeViewerAuxiliaryTab[] {
  return contributions.map((contribution) => ({
    id: contribution.id,
    title: contribution.title,
    label: contribution.label,
    // 图标：壳自身可以给节点（如运行中圆点），mod 只能给 iconId（bundled 图标词表）。
    icon: contribution.icon ?? (contribution.iconId
      ? renderShellContributionIcon(contribution.iconId, 14)
      : null),
    active: context.activePanelId === contribution.id,
    onSelect: () => context.onSelect(contribution.id),
    onClose: () => context.onClose(contribution.id),
    content: <ShellSidePanelContent contribution={contribution} ports={context.ports} />,
  }))
}
