import { type ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { VelarSailMark } from '@velaros-ai/ui/conversation'

import { useI18n } from '@/i18n/core/I18nContext'

type StartupIntroProps = {
  isReady: boolean
  isRevealing: boolean
}

export function StartupIntro({ isReady, isRevealing }: StartupIntroProps): ReactElement {
  const { t } = useI18n()

  return (
    <div
      className={StyleUtils.cn(
        'appStartupIntro',
        isReady && 'appStartupIntroReady',
        isRevealing && 'appStartupIntroRevealing'
      )}
      aria-busy={!isReady}
    >
      <div className="appStartupSailScene">
        <VelarSailMark motion="steady" size="splash" windLineMotion="slide" />
      </div>
      {isReady && <div className="appStartupIntroWord">VelarOS</div>}
      <div className="appStartupProgress" aria-hidden="true">
        <div className="appStartupProgressTrack">
          <div className="appStartupProgressBar" />
        </div>
        <div className="appStartupProgressText">
          {t(isReady ? 'startup.ready' : 'startup.loadingWorkspace')}
        </div>
      </div>
    </div>
  )
}
