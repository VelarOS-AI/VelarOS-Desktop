import React, { Suspense, lazy, useEffect, useState } from 'react'
import { HashRouter } from 'react-router-dom'
import { VelarSailMark } from './components/brand'
import { GlobalMessageProvider } from './contexts/GlobalMessageContext'
import { AppConfigProvider } from './hooks/app/provider/AppConfigProvider'
import { I18nProvider } from './i18n'
import { ComponentLibraryPage } from './pages/ComponentLibraryPage'

let appRuntimeModulePromise: Promise<{ default: React.ComponentType }> | null = null

function getAppRuntimeModulePromise(): Promise<{ default: React.ComponentType }> {
  appRuntimeModulePromise ??= import('./AppRuntime').then((module) => {
    return { default: module.AppRuntime }
  })

  return appRuntimeModulePromise
}

const LazyAppRuntime = lazy(async () => {
  return getAppRuntimeModulePromise()
})

const StartupIntroMinimumMs = 2600
const StartupReadyHoldMs = 1180
const StartupRevealDurationMs = 720

type StartupPhase = 'loading' | 'ready' | 'revealing' | 'runtime'

type StartupIntroProps = {
  isReady: boolean
  isRevealing: boolean
}

function StartupIntro({ isReady, isRevealing }: StartupIntroProps): React.ReactElement {
  const className = [
    'appStartupIntro',
    isReady ? 'appStartupIntroReady' : '',
    isRevealing ? 'appStartupIntroRevealing' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={className} aria-busy={!isReady}>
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

function isComponentLibraryPreviewRuntime(): boolean {
  if (!import.meta.env.DEV || typeof window === 'undefined' || window.api) {
    return false
  }

  return (
    window.location.hash.startsWith('#/component-library') ||
    window.location.pathname === '/component-library'
  )
}

function ComponentLibraryPreviewRuntime(): React.ReactElement {
  return (
    <AppConfigProvider>
      <I18nProvider>
        <GlobalMessageProvider>
          <ComponentLibraryPage />
        </GlobalMessageProvider>
      </I18nProvider>
    </AppConfigProvider>
  )
}

function StartupSequence(): React.ReactElement {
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

function RootRuntime(): React.ReactElement {
  if (isComponentLibraryPreviewRuntime()) {
    return <ComponentLibraryPreviewRuntime />
  }

  return (
    <HashRouter>
      <AppConfigProvider>
        <I18nProvider>
          <StartupSequence />
        </I18nProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
