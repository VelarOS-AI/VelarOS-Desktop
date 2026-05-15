import { type ReactElement } from 'react'

import { useI18n } from '@/i18n/core/I18nProvider'

import { VelarSailMark } from '../components/brand'
import { StyleUtils } from '../utils/style/style.utils'

export type StartupIntroProps = {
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
        <VelarSailMark />
      </div>
      {isReady ? <div className="appStartupIntroWord">VelarOS</div> : null}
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
