/** 窗口内共享目录快照。首次订阅启动读取，最后一个订阅离开后使在途读取失效。 */
import type { DesktopFeatureCatalog, FeatureCatalogChange } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

import { hasEnabledFeature } from './featureAvailability'

interface CatalogSnapshot {
  readonly environment?: DesktopFeatureCatalog['environment']
  readonly profile?: DesktopFeatureCatalog['profile']
  readonly features: DesktopFeatureCatalog['features']
  readonly status: 'loading' | 'ready' | 'failed'
  readonly error?: unknown
}

const initial: CatalogSnapshot = { features: [], status: 'loading' }
let snapshot = initial
let revision = 0
let release: (() => void) | undefined
const listeners = new Set<() => void>()
const changeListeners = new Set<(change: FeatureCatalogChange) => void>()

function publish(next: CatalogSnapshot): void {
  snapshot = next
  for (const notify of listeners) notify()
}

async function refresh(): Promise<void> {
  const request = ++revision
  try {
    const catalog = Result.unwrap(await rendererIpc.settings.listFeatures())
    if (request === revision) publish({ ...catalog, status: 'ready' })
  } catch (error) {
    if (request !== revision) return
    Log.tag('FeatureCatalog').warn('读取能力目录失败', { error })
    publish({ ...snapshot, status: 'failed', error })
  }
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify)
  if (listeners.size === 1) {
    release = rendererIpc.settings.onFeaturesChanged((change) => {
      // 撤销与换代先卸载当前视图，随后用完整目录核对新代次。
      for (const listener of changeListeners) listener(change)
      if (snapshot.features.length) {
        if (change.kind === 'activation' && !change.enabled) {
          publish({
            ...snapshot,
            features: snapshot.features.map((feature) =>
              feature.id === change.id ? { ...feature, enabled: false } : feature
            ),
          })
        } else if (change.kind !== 'activation') {
          publish({
            ...snapshot,
            status: 'loading',
            features: snapshot.features.filter(
              (feature) =>
                feature.id !== change.id ||
                (change.kind === 'installed' && feature.generation === change.generation)
            ),
          })
        }
      }
      void refresh()
    })
    void refresh()
  }
  return () => {
    listeners.delete(notify)
    if (listeners.size) return
    revision++
    release?.()
    release = undefined
    snapshot = initial
  }
}

function onChange(listener: (change: FeatureCatalogChange) => void): () => void {
  changeListeners.add(listener)
  return () => {
    changeListeners.delete(listener)
  }
}

export const featureCatalogStore = {
  getSnapshot: () => snapshot,
  isEnabled: (id: string) => hasEnabledFeature(snapshot.features, id),
  subscribe,
  refresh,
  onChange,
}
