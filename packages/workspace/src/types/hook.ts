export type HookEvent =
  | "BeforeRead"
  | "AfterRead"
  | "BeforeSearch"
  | "AfterSearch"
  | "BeforeResolve"
  | "AfterResolve"
  | "BeforePrepareEdit"
  | "AfterPrepareEdit"
  | "BeforeApplyEdit"
  | "AfterApplyEdit"
  | "BeforeValidate"
  | "AfterValidate"
  | "BeforeRollback"
  | "AfterRollback";

export interface HookContext {
  event: HookEvent;
  kernel: unknown;
  data: unknown;
}

export interface WorkspaceHook {
  id: string;
  event: HookEvent;
  run(ctx: HookContext): Promise<void> | void;
}
