import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConfigKeyValue, DesktopBrowserConfig, SystemConfig } from '@velaros/ipc'

import { AppError, Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { userFacingError } from '@shared/UserFacingError'
import { rendererIpc, rendererIpcAvailable } from '@/ipc'

import type { AppConfigDomainStatus, AppConfigIssue } from './appContext.shared'

type SettingsApi = typeof rendererIpc.settings

interface ConfigDomainAdapter<T> {
  key: ConfigKeyValue
  get: (api: SettingsApi) => Promise<Result<T>>
  set: (api: SettingsApi, value: T, expected: T) => Promise<Result<T>>
}

interface ConfigDomainSnapshot<T> {
  config: Nullable<T>
  operation: Nullable<'loading' | 'saving'>
  issue: Nullable<AppConfigIssue>
}

interface ConfigDomainScope<T> {
  active: boolean
  api: Nullable<SettingsApi>
  snapshot: ConfigDomainSnapshot<T>
  tail: Promise<void>
}

interface ConfigDomainState<T> extends AppConfigDomainStatus {
  config: Nullable<T>
  persist: (updater: (current: T) => T) => Promise<Result<void>>
}

const SystemConfigAdapter: ConfigDomainAdapter<SystemConfig> = {
  key: 'system',
  get: (api) => api.getSystemConfig(),
  set: (api, value, expected) => api.setSystemConfig(value, expected),
}

const BrowserConfigAdapter: ConfigDomainAdapter<DesktopBrowserConfig> = {
  key: 'browser',
  get: (api) => api.getBrowserConfig(),
  set: (api, value, expected) => api.setBrowserConfig(value, expected),
}

/** 一个配置域持有确认快照和读写尾链；只在 Main 回执后发布实际配置。 */
function useConfigDomainState<T>(adapter: ConfigDomainAdapter<T>): ConfigDomainState<T> {
  const [snapshot, setSnapshot] = useState<ConfigDomainSnapshot<T>>({
    config: null,
    operation: 'loading',
    issue: null,
  })
  const scopeRef = useRef<Nullable<ConfigDomainScope<T>>>(null)
  const publish = useCallback(
    (scope: ConfigDomainScope<T>, next: ConfigDomainSnapshot<T>): void => {
      if (!scope.active || scopeRef.current !== scope) return
      scope.snapshot = next
      setSnapshot(next)
    },
    []
  )
  const enqueue = useCallback(
    (
      scope: ConfigDomainScope<T>,
      operation: () => Promise<Result<void>>
    ): Promise<Result<void>> => {
      const pending = scope.tail.then(() =>
        scope.active
          ? operation()
          : Result.fail<void>(new AppError('CLOSED', 'Configuration scope is closed'))
      )
      scope.tail = pending.then(() => undefined)
      return pending
    },
    []
  )
  const load = useCallback(
    async (scope: ConfigDomainScope<T>): Promise<Result<void>> => {
      publish(scope, { ...scope.snapshot, operation: 'loading', issue: null })
      try {
        if (!scope.api)
          throw userFacingError('IPC', 'Configuration IPC is unavailable', {
            key: 'errors.config.unavailable',
          })
        const config = Result.unwrap(await adapter.get(scope.api))
        publish(scope, { config, operation: null, issue: null })
        return Result.ok(undefined)
      } catch (error) {
        const failure = AppError.from(error, 'IPC')
        publish(scope, {
          config: null,
          operation: null,
          issue: { operation: 'load', error: failure },
        })
        return Result.fail(failure)
      }
    },
    [adapter, publish]
  )
  const refresh = useCallback((): Promise<Result<void>> => {
    const scope = scopeRef.current
    if (!scope?.active)
      return Promise.resolve(Result.fail(new AppError('CLOSED', 'Configuration scope is closed')))
    return enqueue(scope, () => load(scope))
  }, [enqueue, load])

  useEffect(() => {
    const scope: ConfigDomainScope<T> = {
      active: true,
      api: rendererIpcAvailable ? rendererIpc.settings : null,
      snapshot: { config: null, operation: 'loading', issue: null },
      tail: Promise.resolve(),
    }
    scopeRef.current = scope
    void enqueue(scope, () => load(scope))
    const unsubscribe = scope.api?.onConfigChangedExternally((event) => {
      if (event.key === adapter.key || (adapter.key === 'system' && event.key === 'chat'))
        void enqueue(scope, () => load(scope))
    })
    return () => {
      scope.active = false
      unsubscribe?.()
    }
  }, [adapter, enqueue, load])

  const persist = useCallback(
    (updater: (current: T) => T): Promise<Result<void>> => {
      const scope = scopeRef.current
      if (!scope?.active)
        return Promise.resolve(Result.fail(new AppError('CLOSED', 'Configuration scope is closed')))
      const api = scope.api
      if (!api || !scope.snapshot.config) {
        const error = userFacingError('IPC', 'Configuration is not ready for a partial update', {
          key: api ? 'errors.config.notReady' : 'errors.config.unavailable',
        })
        publish(scope, { ...scope.snapshot, issue: { operation: 'save', error } })
        return Promise.resolve(Result.fail(error))
      }
      return enqueue(scope, async () => {
        // 前驱写入失败且重读也失败时，不用未知的旧快照继续整份覆盖。
        if (!scope.snapshot.config) {
          const error = userFacingError('IPC', 'Configuration requires an authoritative reload', {
            key: 'errors.config.notReady',
          })
          return Result.fail(error)
        }
        publish(scope, { ...scope.snapshot, operation: 'saving' })
        try {
          const next = updater(scope.snapshot.config)
          const config = Result.unwrap(await adapter.set(api, next, scope.snapshot.config))
          publish(scope, { config, operation: null, issue: null })
          return Result.ok(undefined)
        } catch (error) {
          const failure = AppError.from(error, 'IPC')
          if (scope.active) {
            let config: Nullable<T> = null
            try {
              config = Result.unwrap(await adapter.get(api))
            } catch (reloadError) {
              Log.tag('app-config').warn(
                'Failed to reload configuration after a write failure',
                reloadError
              )
            }
            publish(scope, {
              config,
              operation: null,
              issue: { operation: 'save', error: failure },
            })
          }
          return Result.fail(failure)
        }
      })
    },
    [adapter, enqueue, publish]
  )

  return {
    config: snapshot.config,
    isReady: snapshot.config !== null,
    isLoading: snapshot.operation === 'loading',
    isSaving: snapshot.operation === 'saving',
    issue: snapshot.issue,
    refresh,
    persist,
  }
}

export function useAppConfigState(): {
  system: ConfigDomainState<SystemConfig>
  browser: ConfigDomainState<DesktopBrowserConfig>
} {
  return {
    system: useConfigDomainState(SystemConfigAdapter),
    browser: useConfigDomainState(BrowserConfigAdapter),
  }
}
