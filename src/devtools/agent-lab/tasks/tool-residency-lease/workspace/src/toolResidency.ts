export interface ToolCategory {
  readonly id: string
  readonly tools: readonly string[]
  readonly enabledByDefault: boolean
}

export class ToolResidencyPlanner {
  readonly #categories: ReadonlyMap<string, ToolCategory>
  readonly #enabled = new Set<string>()
  readonly #leaseUntilTurn = new Map<string, number>()

  public constructor(
    categories: readonly ToolCategory[],
    readonly leaseTurns = 2
  ) {
    this.#categories = new Map(categories.map((category) => [category.id, category]))
    for (const category of categories) {
      if (category.enabledByDefault) this.#enabled.add(category.id)
    }
  }

  public pageIn(categoryId: string, turn: number): void {
    const category = this.#categories.get(categoryId)
    if (!category) throw new Error(`Unknown tool category: ${categoryId}`)
    this.#enabled.add(categoryId)
    if (!category.enabledByDefault) this.#leaseUntilTurn.set(categoryId, turn + this.leaseTurns)
  }

  public beginTurn(turn: number): void {
    for (const [categoryId, leaseUntilTurn] of this.#leaseUntilTurn) {
      const category = this.#categories.get(categoryId)!
      if (category.enabledByDefault || turn > leaseUntilTurn) {
        this.#leaseUntilTurn.delete(categoryId)
      }
    }
  }

  public selectToolSchemas(maxCategories: number): readonly string[] {
    const enabled = [...this.#enabled]
    const pinned = enabled
      .filter((categoryId) => this.#leaseUntilTurn.has(categoryId))
      .sort()
    const ordinary = enabled
      .filter((categoryId) => !this.#leaseUntilTurn.has(categoryId))
      .sort()
    return [...pinned, ...ordinary]
      .slice(0, maxCategories)
      .flatMap((categoryId) => this.#categories.get(categoryId)!.tools)
  }

  public isEnabled(categoryId: string): boolean {
    return this.#enabled.has(categoryId)
  }

  public hasResidencyLease(categoryId: string): boolean {
    return this.#leaseUntilTurn.has(categoryId)
  }
}
