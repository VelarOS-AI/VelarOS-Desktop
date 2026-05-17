import type { FileAdapter, FileAdapterFactory } from "../types/adapter.js";
import type { FileSnapshot } from "../types/snapshot.js";

export class AdapterRegistry {
  private factories: FileAdapterFactory[] = [];

  register(factory: FileAdapterFactory): void {
    this.factories.push(factory);
  }

  listFactoryIds(): string[] {
    return this.factories.map((f) => f.id);
  }

  async createAdapters(snapshot: FileSnapshot, kernel: unknown): Promise<FileAdapter[]> {
    const adapters: FileAdapter[] = [];
    for (const factory of this.factories) {
      if (await factory.canHandle(snapshot)) {
        adapters.push(await factory.create({ snapshot, kernel }));
      }
    }
    adapters.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    return adapters;
  }
}
