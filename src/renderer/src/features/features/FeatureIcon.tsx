import type { ReactElement } from 'react'
import type { DesktopFeature } from '@velaros/ipc'
import { CalendarDotsIcon } from '@phosphor-icons/react/dist/csr/CalendarDots'
import { UsersThreeIcon } from '@phosphor-icons/react/dist/csr/UsersThree'
import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { PlugsConnectedIcon } from '@phosphor-icons/react/dist/csr/PlugsConnected'
import { ChartLineUpIcon } from '@phosphor-icons/react/dist/csr/ChartLineUp'
import { ChatsCircleIcon } from '@phosphor-icons/react/dist/csr/ChatsCircle'
import { CodeIcon } from '@phosphor-icons/react/dist/csr/Code'
import { BrowserIcon } from '@phosphor-icons/react/dist/csr/Browser'
import { FilesIcon } from '@phosphor-icons/react/dist/csr/Files'
import { CubeIcon } from '@phosphor-icons/react/dist/csr/Cube'
import { CursorClickIcon } from '@phosphor-icons/react/dist/csr/CursorClick'
import { MarkdownLogoIcon } from '@phosphor-icons/react/dist/csr/MarkdownLogo'
import { GithubLogoIcon } from '@phosphor-icons/react/dist/csr/GithubLogo'
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt'
import { EnvelopeSimpleIcon } from '@phosphor-icons/react/dist/csr/EnvelopeSimple'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { FileMdIcon } from '@phosphor-icons/react/dist/csr/FileMd'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'

import { DesktopFeatureIds } from './featureAvailability'
import type { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/features/FeatureSettingsSection.module.css'

// 内置和分发包使用同一份视觉标识，安装、更新及停用不改变卡片图标。
type IconStyle = readonly [typeof CodeIcon, `text-${string}-${number}`]
const officialIcons: ReadonlyMap<string, IconStyle> = new Map<string, IconStyle>([
  [DesktopFeatureIds.tasks, [CalendarDotsIcon, 'text-teal-600']],
  [DesktopFeatureIds.people, [UsersThreeIcon, 'text-amber-700']],
  [DesktopFeatureIds.memory, [BrainIcon, 'text-pink-600']],
  [DesktopFeatureIds.mcpServer, [PlugsConnectedIcon, 'text-emerald-700']],
  [DesktopFeatureIds.visualization, [ChartLineUpIcon, 'text-purple-600']],
  [DesktopFeatureIds.feedback, [ChatsCircleIcon, 'text-orange-600']],
  [DesktopFeatureIds.project, [CodeIcon, 'text-blue-600']],
  [DesktopFeatureIds.browser, [BrowserIcon, 'text-sky-600']],
  [DesktopFeatureIds.office, [FilesIcon, 'text-teal-700']],
  [DesktopFeatureIds.development, [CubeIcon, 'text-indigo-600']],
  [DesktopFeatureIds.computer, [CursorClickIcon, 'text-violet-600']],
  [DesktopFeatureIds.markitdown, [MarkdownLogoIcon, 'text-slate-600']],
  ['@velaros-ai/skill-tool-gh', [GithubLogoIcon, 'text-slate-800']],
  ['@velaros-ai/skill-tool-lark-cli', [PaperPlaneTiltIcon, 'text-cyan-600']],
  ['@velaros-ai/skill-tool-gws', [EnvelopeSimpleIcon, 'text-red-600']],
  [DesktopFeatureIds.toolSetup, [WrenchIcon, 'text-blue-700']],
])

function iconStyle(feature: DesktopFeature): IconStyle {
  if (feature.builtin || feature.distributionId) {
    const official = officialIcons.get(feature.id)
    if (official) return official
  }
  switch (feature.source) {
    case 'codex':
      return [TerminalWindowIcon, 'text-violet-600']
    case 'markdown':
      return [FileMdIcon, 'text-teal-700']
    default:
      return [PuzzlePieceIcon, 'text-slate-600']
  }
}

export function featureSource(feature: DesktopFeature, t: ReturnType<typeof useI18n>['t']): string {
  if (feature.builtin || feature.distributionId) return t('settings.featureOfficial')
  switch (feature.source) {
    case 'codex':
      return 'Codex'
    case 'markdown':
      return 'Markdown'
    default:
      return t('settings.featureImported')
  }
}

export function FeatureIcon({ feature }: { feature: DesktopFeature }): ReactElement {
  const [Icon, tone] = iconStyle(feature)
  return (
    <span className={`${styles.icon} ${tone}`} data-feature={feature.id}>
      <Icon size={24} weight="duotone" aria-hidden="true" />
    </span>
  )
}
