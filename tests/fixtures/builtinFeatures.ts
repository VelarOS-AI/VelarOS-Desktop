import {
  BuiltinFeatureAccess,
  type FeatureActivation,
} from '../../src/main/application/runtime/BuiltinFeatureAccess'

type Listener = Parameters<FeatureActivation['subscribeActivation']>[0]

/** 测试直接驱动功能中心的宿主合同，覆盖订阅、快速重开和退订。 */
export class TestFeatureActivation implements FeatureActivation {
  private readonly enabled: Set<string>
  private readonly listeners = new Set<Listener>()
  public readonly access: BuiltinFeatureAccess

  constructor(...enabled: string[]) {
    this.enabled = new Set(enabled)
    this.access = new BuiltinFeatureAccess(this)
  }

  public isEnabled(id: string): boolean {
    return this.enabled.has(id)
  }

  public subscribeActivation(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public async set(id: string, enabled: boolean): Promise<void> {
    if (enabled) this.enabled.add(id)
    else this.enabled.delete(id)
    for (const listener of this.listeners) await listener(id, enabled)
  }
}
