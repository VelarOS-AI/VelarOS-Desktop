import {
  BookOpenIcon,
  ChartBarIcon,
  CornersInIcon,
  CornersOutIcon,
  FileCodeIcon,
  FolderIcon,
  GearIcon,
  LightningIcon,
  NoteIcon,
  PuzzlePieceIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { WorkspaceSpaceKindValues } from '@shared/capabilities/DesktopCapabilityScopes'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'

import { FallbackShellContributionIconId } from './shellContributionRegistry'

/**
 * 壳贡献的 **bundled 图标注册表**：`iconId` → 图标节点。
 *
 * 为什么 manifest 里是 `iconId` 而不是组件引用（蓝图 §10.3，沿用 §3.3 对 `SpaceContribution.iconId`
 * 的同一条修正）：组件引用一进 manifest，声明式就破了，`ui` 节也就不再是纯数据信封。
 *
 * 词表是**封闭集合、由官方演进**：不认识的 id 不拒载贡献，回落通用扩展图标 + 保留 id 作 title
 * ——图标错了是外观问题，不是安全问题，为它拒载一个功能正常的 mod 不划算（形态宽容）。
 *
 * 空间图标由 `WorkspaceSpaceKind` 闭集派生（`space-<kind>`），不手抄——空间增删时词表自动跟随。
 */

type ShellContributionIconRenderer = (size: number) => ReactElement

const StaticShellContributionIcons: ReadonlyMap<string, ShellContributionIconRenderer> = new Map([
  // —— 官方内置件在用的 ——
  ['stage-expand', (size) => <CornersOutIcon size={size} />],
  ['stage-restore', (size) => <CornersInIcon size={size} />],
  ['file-tree', (size) => <FolderIcon size={size} weight="duotone" />],
  ['side-panel', (size) => <SidebarSimpleIcon size={size} />],
  ['debug-panel', (size) => <WrenchIcon size={size} weight="bold" />],
  ['skill', (size) => <FileCodeIcon size={size} weight="duotone" />],
  // —— 给 mod 的通用词条 ——
  ['extension', (size) => <PuzzlePieceIcon size={size} />],
  ['sparkle', (size) => <SparkleIcon size={size} />],
  ['gear', (size) => <GearIcon size={size} />],
  ['book', (size) => <BookOpenIcon size={size} />],
  ['chart', (size) => <ChartBarIcon size={size} />],
  ['lightning', (size) => <LightningIcon size={size} />],
  ['note', (size) => <NoteIcon size={size} />],
])

function buildSpaceIconId(space: string): string {
  return `space-${space}`
}

const SpaceShellContributionIcons: ReadonlyMap<string, ShellContributionIconRenderer> = new Map(
  WorkspaceSpaceKindValues.map((space) => [
    buildSpaceIconId(space),
    (size: number) => <WorkspaceSpaceIcon space={space} size={size} weight="bold" />,
  ])
)

/** 词表全集（mod-dev 文档与探针据此核对，不许手抄第二份）。 */
export const ShellContributionIconIds: readonly string[] = [
  ...StaticShellContributionIcons.keys(),
  ...SpaceShellContributionIcons.keys(),
]

export function isKnownShellContributionIconId(iconId: string): boolean {
  return StaticShellContributionIcons.has(iconId) || SpaceShellContributionIcons.has(iconId)
}

export function getShellContributionSpaceIconId(space: string): string {
  return buildSpaceIconId(space)
}

export function renderShellContributionIcon(iconId: string, size = 18): ReactElement {
  const renderer =
    StaticShellContributionIcons.get(iconId)
    ?? SpaceShellContributionIcons.get(iconId)
    ?? StaticShellContributionIcons.get(FallbackShellContributionIconId)

  return renderer ? renderer(size) : <PuzzlePieceIcon size={size} />
}
