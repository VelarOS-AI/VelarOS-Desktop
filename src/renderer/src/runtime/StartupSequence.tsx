import { lazy, type ReactElement, Suspense, useEffect, useState } from 'react'

import { useTimerScope } from '@hooks/generic'

import { getAppRuntimeModulePromise } from './appRuntimeLazy'
import {
  StartupIntroMinimumMs,
  StartupReadyHoldMs,
  StartupRevealDurationMs,
} from './startupConstants'
import { StartupIntro } from './StartupIntro'

const LazyAppRuntime = lazy(async () => getAppRuntimeModulePromise())

type StartupPhase = 'loading' | 'ready' | 'revealing' | 'runtime'

export function StartupSequence(): ReactElement {
  const [phase, setPhase] = useState<StartupPhase>('loading')
  const timers = useTimerScope('StartupSequence')

  useEffect(() => {
    let isMounted = true

    const minimumIntroPromise = timers.sleep(StartupIntroMinimumMs)

    void Promise.all([getAppRuntimeModulePromise(), minimumIntroPromise])
      .then(() => {
        if (!isMounted) {
          return
        }

        setPhase('ready')
        timers.after(StartupReadyHoldMs, () => {
          if (isMounted) {
            setPhase('revealing')
          }
        })
        timers.after(StartupReadyHoldMs + StartupRevealDurationMs, () => {
          if (isMounted) {
            setPhase('runtime')
          }
        })
      })
      .catch((reason: unknown) => {
        // TimerScope.dispose()（Strict Mode / HMR 卸载）会中止 sleep，避免未处理 rejection 卡住热更新.
        if (reason instanceof Error && reason.name === 'AbortError') {
          return
        }
        throw reason
      })

    return () => {
      isMounted = false
    }
  }, [timers])

  const shouldRenderRuntime = phase !== 'loading'
  const shouldRenderIntro = phase !== 'runtime'

  return (
    <div className="appStartupRoot">
      {shouldRenderRuntime ? (
        <Suspense fallback={null}>
          <LazyAppRuntime />
        </Suspense>
      ) : null}
      {shouldRenderIntro ? (
        <StartupIntro
          isReady={phase === 'ready' || phase === 'revealing'}
          isRevealing={phase === 'revealing'}
        />
      ) : null}
    </div>
  )
}
