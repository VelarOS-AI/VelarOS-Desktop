import ElectronStoreImport from 'electron-store'
import { storagePathService } from '../core/PathService'
import { PersistedConfigStoreSchema, type PersistedConfigStoreInput } from './configSchemas'
import { ConfigStoreNormalizer, type ConfigStoreShape } from './ConfigStoreNormalizer'

const ElectronStoreCtor: typeof ElectronStoreImport =
  (
    ElectronStoreImport as typeof ElectronStoreImport & {
      default?: typeof ElectronStoreImport
    }
  ).default ?? ElectronStoreImport

class ConfigStore {
  private readonly log = Log.tag('ConfigStore')
  private readonly configDir: string
  private readonly store: ElectronStoreImport<PersistedConfigStoreInput>
  private readonly normalizer = new ConfigStoreNormalizer()

  constructor() {
    this.configDir = storagePathService.getConfigDir()
    this.store = new ElectronStoreCtor<PersistedConfigStoreInput>({
      accessPropertiesByDotNotation: false,
      clearInvalidConfig: false,
      cwd: this.configDir,
      name: 'settings',
    })
  }

  readStore(): ConfigStoreShape {
    try {
      const parsed = this.readPersistedStore()
      const normalized = this.normalizer.normalizeStore(parsed)

      if (this.normalizer.hasNormalizationChanges(parsed, normalized)) {
        this.writeStore(normalized)
      }

      return this.normalizer.cloneValue(normalized)
    } catch (error) {
      this.log.warn('failed to read config, using defaults', error)
      return this.normalizer.getDefaultStore()
    }
  }

  writeStore(store: ConfigStoreShape): void {
    storagePathService.getConfigDir()
    this.store.store = this.normalizer.toPersistedStore(store)
  }

  getChatConfig(): ConfigStoreShape['chat'] {
    return this.readStore().chat
  }

  getSystemConfig(): ConfigStoreShape['system'] {
    return this.readStore().system
  }

  private readPersistedStore(): PersistedConfigStoreInput {
    return PersistedConfigStoreSchema.parse(
      this.normalizer.cloneValue(this.store.store)
    ) as PersistedConfigStoreInput
  }
}

export { ConfigStore }
export type { ConfigStoreShape }
