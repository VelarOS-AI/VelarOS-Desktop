import type { ReactElement } from 'react'

import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell/RenderErrorBoundary'
import type { ModShellPageContribution } from '@/features/shell/contributions/modShellContributionModel'
import { ShellRendererTierContent } from '@/features/shell/contributions/ShellContributionSurfaces'
import { useShellIntentPorts } from '@/features/shell/contributions/useShellContributions'

import styles from './ExternalModPageSurface.module.css'

interface ExternalModPageSurfaceProps {
  contribution: ModShellPageContribution
}

/**
 * 外部页面只是一种新的壳落点，内容仍复用 T1/T2/T3 唯一分派。
 * T2 因而继续走既有 sandbox iframe；T3 继续走既有受信模块装载器，不在页面层执行字符串代码。
 */
export function ExternalModPageSurface({
  contribution,
}: ExternalModPageSurfaceProps): ReactElement {
  const ports = useShellIntentPorts()
  return (
    <main
      className={styles.root}
      aria-label={contribution.label}
      data-tier={contribution.renderer.tier}
    >
      <RenderErrorBoundary
        scope={`external-mod-page:${contribution.id}`}
        selfHeal={renderErrorSelfHealPort}
        resetKeys={[contribution]}
        fallback={() => null}
      >
        <div className={styles.content}>
          <ShellRendererTierContent
            renderer={contribution.renderer}
            origin={{ contributionId: contribution.id, modId: contribution.source.modId }}
            title={contribution.label}
            ports={ports}
            fillSandbox
          />
        </div>
      </RenderErrorBoundary>
    </main>
  )
}
