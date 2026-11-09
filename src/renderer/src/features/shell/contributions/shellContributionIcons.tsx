import { BookOpenIcon } from '@phosphor-icons/react/dist/csr/BookOpen'
import { ChartBarIcon } from '@phosphor-icons/react/dist/csr/ChartBar'
import { CornersInIcon } from '@phosphor-icons/react/dist/csr/CornersIn'
import { CornersOutIcon } from '@phosphor-icons/react/dist/csr/CornersOut'
import { FileCodeIcon } from '@phosphor-icons/react/dist/csr/FileCode'
import { FolderIcon } from '@phosphor-icons/react/dist/csr/Folder'
import { GearIcon } from '@phosphor-icons/react/dist/csr/Gear'
import { LightningIcon } from '@phosphor-icons/react/dist/csr/Lightning'
import { NoteIcon } from '@phosphor-icons/react/dist/csr/Note'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'
import { SidebarSimpleIcon } from '@phosphor-icons/react/dist/csr/SidebarSimple'
import { SparkleIcon } from '@phosphor-icons/react/dist/csr/Sparkle'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'
import type { ReactElement } from 'react'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceIcon } from '@/components/business/workspace/WorkspaceSpaceIcon'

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
 * 空间图标按注册身份即时查询（`space-<kind>`），Feature 增删时无需重建图标表。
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

export function renderShellContributionIcon(iconId: string, size = 18): ReactElement {
  const space = iconId.startsWith('space-')
    ? spaceRegistry.resolve(iconId.slice('space-'.length))
    : null
  if (space) return <WorkspaceSpaceIcon space={space.id} size={size} weight="bold" />
  const renderer =
    StaticShellContributionIcons.get(iconId) ??
    StaticShellContributionIcons.get(FallbackShellContributionIconId)

  return renderer ? renderer(size) : <PuzzlePieceIcon size={size} />
}
