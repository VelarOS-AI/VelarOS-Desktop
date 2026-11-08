import { lazy, type ReactElement, Suspense, useEffect, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'

import { useTimerScope } from '@/hooks/ui/useTimerScope'

import { getAppRuntimeModulePromise } from './appRuntimeLazy'
import {
  StartupIntroMinimumMs,
  StartupReadyHoldMs,
  StartupRevealDurationMs,
} from './startupConstants'
import { StartupIntro } from './StartupIntro'

const LazyAppRuntime = lazy(getAppRuntimeModulePromise)

type StartupPhase = 'loading' | 'ready' | 'revealing' | 'runtime'

export function StartupSequence(): ReactElement {
  const [phase, setPhase] = useState<StartupPhase>('loading')
  const timers = useTimerScope('StartupSequence')

  useEffect(() => {
    let isMounted = true

    const minimumIntroPromise = timers.sleep(StartupIntroMinimumMs)

    void Promise.all([getAppRuntimeModulePromise(), minimumIntroPromise])
      .then(() => {
        if (!isMounted) return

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
      .catch((error: unknown) => {
        // 卸载会撤销计时；加载失败由同一 lazy 渲染链交给错误边界，不再另抛未处理拒绝。
        if (isMounted) Log.tag('startup').warn('Startup resources did not become ready', error)
      })

    return () => {
      isMounted = false
    }
  }, [timers])

  const shouldRenderIntro = phase !== 'runtime'

  return (
    <div className="appStartupRoot">
      <Suspense fallback={null}>
        <LazyAppRuntime />
      </Suspense>
      {shouldRenderIntro && (
        <StartupIntro
          isReady={phase === 'ready' || phase === 'revealing'}
          isRevealing={phase === 'revealing'}
        />
      )}
    </div>
  )
}
