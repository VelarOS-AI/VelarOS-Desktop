import type { IconProps } from '@phosphor-icons/react'
import type { ComponentType, ReactElement } from 'react'

import type { SystemModOverview } from '@velaros/ipc'

import {
  materializeModShellPageContributions,
  type ModShellPageContribution,
} from '@/features/shell/contributions/modShellContributionModel'
import { renderShellContributionIcon } from '@/features/shell/contributions/shellContributionIcons'

import { ExternalModPageSurface } from './ExternalModPageSurface'
import { definePage, type PageDefinition } from './pageTypes'

function buildPageIcon(contribution: ModShellPageContribution): ComponentType<IconProps> {
  return function ExternalModPageIcon({ size = 16 }: IconProps): ReactElement {
    return renderShellContributionIcon(
      contribution.iconId,
      typeof size === 'number' ? size : Number.parseFloat(size) || 16
    )
  }
}

/** overview 快照 → 外部页面定义；输入一变就整体重建，因此启停无需重启。 */
export function buildExternalModPageDefinitions(
  overview: Nullable<SystemModOverview>
): readonly PageDefinition[] {
  return materializeModShellPageContributions(overview).map((contribution) =>
    definePage({
      id: contribution.id,
      path: contribution.path,
      label: contribution.label,
      icon: buildPageIcon(contribution),
      order: contribution.order,
      showInSidebar: contribution.showInSidebar,
      ownerModId: contribution.source.modId,
      render: () => <ExternalModPageSurface contribution={contribution} />,
    })
  )
}
