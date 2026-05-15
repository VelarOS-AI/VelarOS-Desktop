import type { EditIntent, PreparedPatch } from "./edit.js";
import type { CorePolicy } from "./policy.js";
import type { FileSnapshot } from "./snapshot.js";
import type { ResolvedTarget } from "./target.js";

export interface PatchStrategyInput {
  intent: EditIntent;
  target?: ResolvedTarget;
  snapshot?: FileSnapshot;
  policy: CorePolicy;
}

export interface PatchStrategy {
  id: string;
  priority?: number;
  canHandle(input: PatchStrategyInput): boolean;
  prepare(input: PatchStrategyInput): Promise<PreparedPatch[]> | PreparedPatch[];
}
