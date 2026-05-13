import { lazy, Suspense, useEffect, useState, type ReactElement } from 'react'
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

  useEffect(() => {
    let isMounted = true
    const timers: number[] = []

    const minimumIntroPromise = new Promise<void>((resolve) => {
      timers.push(window.setTimeout(resolve, StartupIntroMinimumMs))
    })

    void Promise.all([getAppRuntimeModulePromise(), minimumIntroPromise]).then(() => {
      if (!isMounted) {
        return
      }

      setPhase('ready')
      timers.push(
        window.setTimeout(() => {
          if (isMounted) {
            setPhase('revealing')
          }
        }, StartupReadyHoldMs)
      )
      timers.push(
        window.setTimeout(() => {
          if (isMounted) {
            setPhase('runtime')
          }
        }, StartupReadyHoldMs + StartupRevealDurationMs)
      )
    })

    return () => {
      isMounted = false
      timers.forEach((timer) => window.clearTimeout(timer))
    }
  }, [])

  const shouldRenderRuntime = phase === 'revealing' || phase === 'runtime'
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
