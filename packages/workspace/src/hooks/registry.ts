import type { HookEvent, WorkspaceHook } from "../types/hook.js";

export class HookRegistry {
  private hooks: WorkspaceHook[] = [];

  register(hook: WorkspaceHook): void {
    this.hooks.push(hook);
  }

  list(): WorkspaceHook[] {
    return [...this.hooks];
  }

  async emit(event: HookEvent, kernel: unknown, data: unknown): Promise<void> {
    for (const hook of this.hooks.filter((h) => h.event === event)) {
      await hook.run({ event, kernel, data });
    }
  }
}
