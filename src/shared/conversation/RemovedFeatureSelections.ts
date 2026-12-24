import type { FeatureCatalogChange, FeatureSelection } from '@velaros/ipc'

/** 卸载撤回该 ID 的全部旧代次，重装后只有新安装的代次能再次被选中。 */
export class RemovedFeatureSelections {
  private readonly reinstalled = new Map<string, Set<string>>()

  public get active(): boolean {
    return this.reinstalled.size > 0
  }

  public record(change: FeatureCatalogChange): void {
    if (change.kind === 'removed') this.reinstalled.set(change.id, new Set())
    else if (change.kind === 'installed') this.reinstalled.get(change.id)?.add(change.generation)
  }

  public removed(id: string, generation: string): boolean {
    const allowed = this.reinstalled.get(id)
    return !!allowed && !allowed.has(generation)
  }

  public filter(selections: readonly FeatureSelection[]): readonly FeatureSelection[] {
    if (!this.active || !selections.some(({ id, generation }) => this.removed(id, generation)))
      return selections
    return selections.filter(({ id, generation }) => !this.removed(id, generation))
  }
}
