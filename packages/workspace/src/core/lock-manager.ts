import { id } from "../utils/id.js";
import { WorkspaceError } from "../errors.js";

export interface WorkspaceLock {
  lockId: string;
  owner: string;
  paths: string[];
  createdAt: number;
}

export class LockManager {
  private locks = new Map<string, WorkspaceLock>();

  async lock(paths: string[], owner: string): Promise<WorkspaceLock> {
    const normalized = [...new Set(paths)].sort();
    for (const path of normalized) {
      const existing = this.locks.get(path);
      if (existing && existing.owner !== owner) {
        throw new WorkspaceError("CONFLICT_WITH_EXTERNAL_EDIT", `Path is locked: ${path}`, { existing });
      }
    }
    const lock: WorkspaceLock = { lockId: id("lock"), owner, paths: normalized, createdAt: Date.now() };
    for (const path of normalized) this.locks.set(path, lock);
    return lock;
  }

  async unlock(lockId: string): Promise<void> {
    for (const [path, lock] of [...this.locks.entries()]) {
      if (lock.lockId === lockId) this.locks.delete(path);
    }
  }

  isLocked(path: string): boolean {
    return this.locks.has(path);
  }

  list(): string[] {
    return [...this.locks.keys()];
  }
}
