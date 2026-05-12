import { toErrorObject } from "./errors.js";

export type WorkspaceResult<T> =
  | { ok: true; data: T; meta?: Record<string, unknown> }
  | { ok: false; error: ReturnType<typeof toErrorObject>; meta?: Record<string, unknown> };

export async function asWorkspaceResult<T>(fn: () => Promise<T> | T, meta?: Record<string, unknown>): Promise<WorkspaceResult<T>> {
  try {
    return { ok: true, data: await fn(), meta };
  } catch (error) {
    return { ok: false, error: toErrorObject(error), meta };
  }
}
