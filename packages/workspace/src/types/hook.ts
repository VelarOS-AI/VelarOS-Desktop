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
  kernel: any;
  data: any;
}

export interface WorkspaceHook {
  id: string;
  event: HookEvent;
  run(ctx: HookContext): Promise<void> | void;
}
