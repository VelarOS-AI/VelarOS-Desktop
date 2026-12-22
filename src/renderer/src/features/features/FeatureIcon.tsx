import type { ReactElement } from 'react'
import type { DesktopFeature } from '@velaros/ipc'
import { ChartLineUpIcon } from '@phosphor-icons/react/dist/csr/ChartLineUp'
import { FilesIcon } from '@phosphor-icons/react/dist/csr/Files'
import { FileMdIcon } from '@phosphor-icons/react/dist/csr/FileMd'
import { ChatsCircleIcon } from '@phosphor-icons/react/dist/csr/ChatsCircle'
import { MonitorIcon } from '@phosphor-icons/react/dist/csr/Monitor'
import { CodeIcon } from '@phosphor-icons/react/dist/csr/Code'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'

import type { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/features/FeatureSettingsSection.module.css'

const builtinIcons = new Map([
  ['@velaros-ai/skill-computeruse', MonitorIcon],
  ['@velaros-ai/skill-office', FilesIcon],
  ['@velaros-ai/skill-problem-feedback', ChatsCircleIcon],
  ['@velaros-ai/skill-project', CodeIcon],
  ['visualization', ChartLineUpIcon],
])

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
  const Icon = feature.builtin
    ? (builtinIcons.get(feature.id) ?? PuzzlePieceIcon)
    : feature.source === 'codex'
      ? TerminalWindowIcon
      : feature.source === 'markdown'
        ? FileMdIcon
        : PuzzlePieceIcon
  return (
    <span className={styles.icon} data-source={feature.source} data-feature={feature.id}>
      <Icon size={24} weight="duotone" aria-hidden="true" />
    </span>
  )
}
