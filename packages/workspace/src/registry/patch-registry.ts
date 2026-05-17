import { WorkspaceError } from "../errors.js";
import type { PatchStrategy, PatchStrategyInput } from "../types/patch.js";

export class PatchStrategyRegistry {
  private strategies: PatchStrategy[] = [];

  public register(strategy: PatchStrategy): void {
    this.strategies.push(strategy);
    this.strategies.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  public listIds(): string[] {
    return this.strategies.map((s) => s.id);
  }

  public select(input: PatchStrategyInput): PatchStrategy {
    const strategy = this.strategies.find((s) => s.canHandle(input));
    if (!strategy) {
      throw new WorkspaceError("NOT_SUPPORTED", `No patch strategy can handle operation ${(input.intent.operation as any).type}`);
    }
    return strategy;
  }
}
