import type { FileAdapterFactory } from "./adapter.js";
import type { PatchStrategy } from "./patch.js";
import type { WorkspaceValidator } from "./validation.js";
import type { WorkspaceHook } from "./hook.js";
import type { PipelineStage } from "./pipeline.js";

export interface WorkspacePlugin {
  name: string;
  version: string;
  setup(ctx: WorkspacePluginContext): Promise<void> | void;
}

export interface WorkspacePluginContext {
  registerAdapterFactory(factory: FileAdapterFactory): void;
  registerPatchStrategy(strategy: PatchStrategy): void;
  registerValidator(validator: WorkspaceValidator): void;
  registerHook(hook: WorkspaceHook): void;
  registerPipelineStage(stage: PipelineStage): void;
}
