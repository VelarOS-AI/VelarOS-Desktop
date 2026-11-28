import { readFileSync } from 'node:fs'

import { isObject } from '@velaros-ai/velaros/core'
import { writeFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import {
  type StoredWebSearchSettings,
  StoredWebSearchSettingsSchema,
} from '../../domain/rules/WebSearchSettingsRules'

import type { SecureStorageApi } from './FileSecureStorage'

/** 网页搜索的本地凭据保存在独立的加密文件。 */
export class WebSearchCredentialStore {
  public constructor(
    private readonly credentialPath: () => string,
    private readonly secureStorage: SecureStorageApi
  ) {}

  public read(): StoredWebSearchSettings {
    let encrypted: Buffer
    try {
      encrypted = readFileSync(this.credentialPath())
    } catch (error) {
      if (isObject(error) && 'code' in error && error.code === 'ENOENT')
        return { provider: 'browser', tavilyApiKey: '', custom: null }
      throw error
    }
    return StoredWebSearchSettingsSchema.parse(
      JSON.parse(this.secureStorage.decryptString(encrypted))
    )
  }

  public write(settings: StoredWebSearchSettings): void {
    const validated = StoredWebSearchSettingsSchema.parse(settings)
    writeFileAtomicallySync(
      this.credentialPath(),
      this.secureStorage.encryptString(JSON.stringify(validated)),
      { mode: 0o600 }
    )
  }
}
