import { AppError } from '@velaros-ai/velaros/core/error'

import type { BrowserServiceApi } from './BrowserService'
import type { FeatureService } from './FeatureService'

type BrowserListener = (browser: Nullable<BrowserServiceApi>) => void

/** 每个已启用的浏览器安装代次独占一份运行时，旧窗口收回后才能交付新端口。 */
export class BrowserFeature {
  private active?: { root: string; service: BrowserServiceApi }
  private draining?: Promise<void>
  private readonly listeners = new Set<BrowserListener>()
  private unsubscribe?: () => void
  private closed = false

  constructor(
    private readonly features: Pick<
      FeatureService,
      'resourceRoot' | 'subscribe' | 'subscribeActivation'
    >,
    private readonly create: (isAvailable: () => boolean) => BrowserServiceApi
  ) {}

  public get current(): Nullable<BrowserServiceApi> {
    const active = this.active
    return active && !this.closed && this.features.resourceRoot('browser') === active.root
      ? active.service
      : null
  }

  public require(): BrowserServiceApi {
    const service = this.current
    if (!service) throw new AppError('UNAVAILABLE', 'Browser Feature is unavailable.')
    return service
  }

  /** 冷启动的目录已读取。安装、替换、卸载以及设置开关都重新核对同一资源根。 */
  public start(): Promise<void> {
    if (!this.closed && !this.unsubscribe) {
      const releaseActivation = this.features.subscribeActivation(() => this.refresh())
      const releaseCatalog = this.features.subscribe(() => this.refresh())
      this.unsubscribe = () => {
        releaseActivation()
        releaseCatalog()
      }
    }
    return this.refresh()
  }

  public subscribe(listener: BrowserListener): () => void {
    listener(this.current)
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public async close(): Promise<void> {
    this.closed = true
    this.unsubscribe?.()
    this.unsubscribe = undefined
    try {
      await this.refresh()
    } finally {
      this.listeners.clear()
    }
  }

  private async refresh(): Promise<void> {
    if (this.active && !this.current) {
      const { service } = this.active
      this.active = undefined
      this.draining = service.close()
      for (const listener of this.listeners) listener(null)
    }
    const draining = this.draining
    if (draining) {
      try {
        await draining
      } finally {
        if (this.draining === draining) this.draining = undefined
      }
    }
    if (this.closed || this.active) return
    const root = this.features.resourceRoot('browser')
    if (!root) return
    const service = this.create(
      () => !this.closed && this.features.resourceRoot('browser') === root
    )
    this.active = { root, service }
    for (const listener of this.listeners) listener(service)
  }
}
