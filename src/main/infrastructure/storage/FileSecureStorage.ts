import { isString } from '@velaros-ai/velaros/core'
import {
  createFileSecretBox,
  type FileSecretBoxApi,
} from '@velaros-ai/velaros/core/utils/FileSecretBox'

import { credentialStorageError } from '../../domain/rules/StorageRules'

/** 账户、桥接和插件共用的凭据加密端口。 */
export interface SecureStorageApi {
  encryptString(value: string): Buffer
  decryptString(encrypted: Buffer): string
}

class FileSecureStorage implements SecureStorageApi {
  private readonly box: FileSecretBoxApi

  public constructor(keyPath: string | (() => string)) {
    this.box = createFileSecretBox({
      keyPath: isString(keyPath) ? () => keyPath : keyPath,
      prefix: Buffer.from('VELAROS-LOCAL-CREDENTIAL-V1\0', 'utf8'),
    })
  }

  public encryptString(value: string): Buffer {
    try {
      return this.box.encrypt(value)
    } catch (error) {
      throw credentialStorageError(error)
    }
  }

  public decryptString(encrypted: Buffer): string {
    try {
      return this.box.decrypt(encrypted)
    } catch (error) {
      throw credentialStorageError(error)
    }
  }
}

/** 产品密钥位置与密文标记由 Desktop 持有，加密机制由 Core 实现。 */
export function createFileSecureStorage(keyPath: string | (() => string)): SecureStorageApi {
  return new FileSecureStorage(keyPath)
}
