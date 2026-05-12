import type { WorkspacePlugin, WorkspacePluginContext } from "../types/plugin.js";
import type { FileAdapterFactory } from "../types/adapter.js";
import type { PatchStrategy } from "../types/patch.js";
import type { WorkspaceValidator } from "../types/validation.js";
import type { WorkspaceHook } from "../types/hook.js";
import type { PipelineStage } from "../types/pipeline.js";

export interface RegistrySink {
  registerAdapterFactory(factory: FileAdapterFactory): void;
  registerPatchStrategy(strategy: PatchStrategy): void;
  registerValidator(validator: WorkspaceValidator): void;
  registerHook(hook: WorkspaceHook): void;
  registerPipelineStage(stage: PipelineStage): void;
}

export class PluginRegistry {
  private plugins: WorkspacePlugin[] = [];

  async install(plugin: WorkspacePlugin, sink: RegistrySink): Promise<void> {
    const ctx: WorkspacePluginContext = {
      registerAdapterFactory: sink.registerAdapterFactory.bind(sink),
      registerPatchStrategy: sink.registerPatchStrategy.bind(sink),
      registerValidator: sink.registerValidator.bind(sink),
      registerHook: sink.registerHook.bind(sink),
      registerPipelineStage: sink.registerPipelineStage.bind(sink),
    };
    await plugin.setup(ctx);
    this.plugins.push(plugin);
  }

  list(): WorkspacePlugin[] {
    return [...this.plugins];
  }
}
