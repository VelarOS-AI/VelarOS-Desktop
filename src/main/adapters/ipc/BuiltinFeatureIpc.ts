import type { FeatureActivation } from '../../application/runtime/BuiltinFeatureAccess'
import type { IpcAdapter } from './IpcEndpoint'

/** 已打开的窗口可以跨越多次启停，通道和订阅分别随功能和应用释放。 */
export class BuiltinFeatureIpc implements IpcAdapter {
  private release?: () => void

  constructor(
    private readonly id: string,
    private readonly features: FeatureActivation,
    private readonly endpoint: IpcAdapter
  ) {}

  public register(): () => void {
    if (this.release) return this.release
    let detach: (() => void) | undefined
    const activate = (enabled: boolean): void => {
      if (enabled) detach ??= this.endpoint.register()
      else {
        const releaseEndpoint = detach
        detach = undefined
        releaseEndpoint?.()
      }
    }
    const unsubscribe = this.features.subscribeActivation((id, enabled) => {
      if (id === this.id) activate(enabled)
    })
    const release = (): void => {
      if (this.release !== release) return
      this.release = undefined
      unsubscribe()
      activate(false)
    }
    this.release = release
    try {
      activate(this.features.isEnabled(this.id))
      return release
    } catch (error) {
      release()
      throw error
    }
  }
}
