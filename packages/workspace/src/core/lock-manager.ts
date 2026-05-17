import { id } from "../utils/id.js";

export interface WorkspaceLock {
  lockId: string;
  owner: string;
  paths: string[];
  createdAt: number;
}

interface PendingWorkspaceLock {
  lock: WorkspaceLock;
  resolve: (lock: WorkspaceLock) => void;
}

export class LockManager {
  private readonly locks = new Map<string, WorkspaceLock>();
  private readonly queue: PendingWorkspaceLock[] = [];

  public async lock(paths: string[], owner: string): Promise<WorkspaceLock> {
    const normalized = [...new Set(paths)].sort();
    const lock: WorkspaceLock = { lockId: id("lock"), owner, paths: normalized, createdAt: Date.now() };
    if (normalized.length === 0) return lock;

    return new Promise<WorkspaceLock>((resolve) => {
      this.queue.push({ lock, resolve });
      this.drainQueue();
    });
  }

  public async unlock(lockId: string): Promise<void> {
    for (const [path, lock] of [...this.locks.entries()]) {
      if (lock.lockId === lockId) this.locks.delete(path);
    }
    this.drainQueue();
  }

  public isLocked(path: string): boolean {
    return this.locks.has(path);
  }

  public list(): string[] {
    return [...this.locks.keys()];
  }

  public queued(): string[] {
    return [...new Set(this.queue.flatMap((entry) => entry.lock.paths))];
  }

  private drainQueue(): void {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (let index = 0; index < this.queue.length; index += 1) {
        const entry = this.queue[index];
        if (!this.canGrant(entry, index)) continue;

        this.queue.splice(index, 1);
        for (const path of entry.lock.paths) this.locks.set(path, entry.lock);
        entry.resolve(entry.lock);
        progressed = true;
        break;
      }
    }
  }

  private canGrant(entry: PendingWorkspaceLock, queueIndex: number): boolean {
    for (const path of entry.lock.paths) {
      if (this.locks.has(path)) return false;
    }

    for (let index = 0; index < queueIndex; index += 1) {
      if (hasPathOverlap(this.queue[index].lock.paths, entry.lock.paths)) return false;
    }

    return true;
  }
}

function hasPathOverlap(left: string[], right: string[]): boolean {
  const rightSet = new Set(right);
  return left.some((path) => rightSet.has(path));
}
