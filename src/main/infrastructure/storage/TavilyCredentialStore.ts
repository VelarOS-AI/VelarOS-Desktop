import { readFileSync, rmSync } from 'node:fs'

import { isObject } from '@velaros-ai/velaros/core'
import { writeFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import type { SecureStorageApi } from './FileSecureStorage'

/** 网页搜索的本地凭据保存在独立的加密文件。 */
export class TavilyCredentialStore {
  public constructor(
    private readonly credentialPath: () => string,
    private readonly secureStorage: SecureStorageApi
  ) {}

  public getApiKey(): string {
    let encrypted: Buffer
    try {
      encrypted = readFileSync(this.credentialPath())
    } catch (error) {
      if (isObject(error) && 'code' in error && error.code === 'ENOENT') return ''
      throw error
    }
    return this.secureStorage.decryptString(encrypted)
  }

  public setApiKey(apiKey: string): void {
    const path = this.credentialPath()
    if (!apiKey) {
      rmSync(path, { force: true })
      return
    }
    writeFileAtomicallySync(path, this.secureStorage.encryptString(apiKey), { mode: 0o600 })
  }
}
