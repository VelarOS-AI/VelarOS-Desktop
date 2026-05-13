import { type ReactElement } from 'react'
import { VelarSailMark } from '../components/brand'
import { StyleUtils } from '../utils/style/style.utils'

export type StartupIntroProps = {
  isReady: boolean
  isRevealing: boolean
}

export function StartupIntro({ isReady, isRevealing }: StartupIntroProps): ReactElement {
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
        <div className="appStartupProgressText">{isReady ? '准备进入' : '加载工作区'}</div>
      </div>
    </div>
  )
}
