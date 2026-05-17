import {
  ArchiveIcon,
  ArrowsClockwiseIcon,
  BinocularsIcon,
  BookOpenUserIcon,
  BrainIcon,
  BrowsersIcon,
  CodeIcon,
  CrosshairSimpleIcon,
  CpuIcon,
  FileDocIcon,
  FileTextIcon,
  FoldersIcon,
  GaugeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  LayoutIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  PlugsIcon,
  TerminalWindowIcon,
  TreeStructureIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { inferToolLeadingKind, type ToolLeadingKind } from '@utils/tool/inferToolLeadingKind'

function iconSize(size: number): number {
  return size
}

export function toolLeadingPhosphorIcon(
  kind: ToolLeadingKind,
  size = 12,
  className?: string
): ReactElement {
  const s = iconSize(size)
  const cn = className

  switch (kind) {
    case 'plan':
      return <ListChecksIcon size={s} className={cn} />
    case 'command':
      return <TerminalWindowIcon size={s} weight="regular" className={cn} />
    case 'file-change':
      return <CodeIcon size={s} weight="regular" className={cn} />
    case 'search':
      return <MagnifyingGlassIcon size={s} weight="bold" className={cn} />
    case 'browse-remote':
      return <GlobeIcon size={s} className={cn} />
    case 'browser':
      return <BrowsersIcon size={s} className={cn} />
    case 'memory':
      return <BrainIcon size={s} weight="regular" className={cn} />
    case 'knowledge':
      return <BookOpenUserIcon size={s} weight="regular" className={cn} />
    case 'git':
      return <GitBranchIcon size={s} weight="regular" className={cn} />
    case 'office-doc':
      return <FileDocIcon size={s} weight="regular" className={cn} />
    case 'artifact':
      return <ArchiveIcon size={s} weight="regular" className={cn} />
    case 'widget':
      return <LayoutIcon size={s} weight="regular" className={cn} />
    case 'read-local':
      return <FileTextIcon size={s} weight="regular" className={cn} />
    case 'install':
      return <PlugsIcon size={s} weight="regular" className={cn} />
    case 'system-tools':
      return <CpuIcon size={s} weight="regular" className={cn} />
    case 'active-project-infer':
      return <CrosshairSimpleIcon size={s} weight="regular" className={cn} />
    case 'dev-environment-summary':
      return <GaugeIcon size={s} weight="regular" className={cn} />
    case 'project-discovery-rescan':
      return <ArrowsClockwiseIcon size={s} weight="regular" className={cn} />
    case 'workspace-roots-manage':
      return <FoldersIcon size={s} weight="regular" className={cn} />
    case 'project-catalog':
      return <BinocularsIcon size={s} weight="regular" className={cn} />
    case 'project-metadata':
      return <InfoIcon size={s} weight="regular" className={cn} />
    case 'workspace-draft':
      return <TreeStructureIcon size={s} weight="regular" className={cn} />
    case 'generic':
    default:
      return <WrenchIcon size={s} weight="regular" className={cn} />
  }
}

export function toolLeadingPhosphorIconForTool(toolName: string, size?: number, className?: string): ReactElement {
  return toolLeadingPhosphorIcon(inferToolLeadingKind(toolName), size, className)
}
