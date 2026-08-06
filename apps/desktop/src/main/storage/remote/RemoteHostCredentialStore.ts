import { readFile, rm } from 'node:fs/promises'

import { AppError } from '@velaros-ai/core/error'
import { writeFileAtomically } from '@velaros-ai/core/utils/FilePersistence'
import type {
  RemoteNodeCredentials,
  RemoteNodeCredentialStore as RemoteNodeCredentialStorePort,
} from '@velaros-ai/remote-host/client'
import { z } from 'zod'

import { storagePathService } from '../core/PathService'
import { electronSecureStorage, type SecureStorageAdapter } from '../core/SecureStorage'

const PersistedRemoteHostCredentialSchema = z.strictObject({
  schemaVersion: z.literal(1),
  clientId: z.string().min(1),
  privateKey: z.string().min(1),
  publicKey: z.string().min(1),
  node: z.strictObject({
    nodeId: z.string().min(1),
    nodeName: z.string().min(1),
    platform: z.enum(['darwin', 'linux', 'win32']),
    arch: z.string().min(1),
    nodeVersion: z.string().min(1),
    epoch: z.string().min(1),
  }),
})

export interface RemoteHostCredentialStoreOptions {
  secureStorage?: SecureStorageAdapter
  statePath?: string
}

/**
 * 远程能力节点的设备私钥存储。
 *
 * 私钥必须过系统安全存储：`chmod 0600` 在 Windows 上是静默 no-op，而这把私钥能冒充本机去
 * 操作另一台机器，光靠文件模式保护不住。
 *
 * 加密不可用时**拒绝写盘**而不是降级成明文——降级会让一台没配好钥匙串的机器悄悄把私钥摊在
 * 磁盘上，而用户看到的仍是「配对成功」。宁可每次重新配对。
 */
export class RemoteHostCredentialStore implements RemoteNodeCredentialStorePort {
  readonly #path: string
  readonly #secureStorage: SecureStorageAdapter

  constructor(hostId: string, options: RemoteHostCredentialStoreOptions = {}) {
    this.#path = options.statePath ?? storagePathService.getRemoteHostCredentialPath(hostId)
    this.#secureStorage = options.secureStorage ?? electronSecureStorage
  }

  public async load(): Promise<Nullable<RemoteNodeCredentials>> {
    let encrypted: Buffer
    try {
      encrypted = await readFile(this.#path)
    } catch {
      return null
    }
    try {
      const parsed = PersistedRemoteHostCredentialSchema.parse(
        JSON.parse(this.#secureStorage.decryptString(encrypted))
      )
      return {
        clientId: parsed.clientId,
        privateKey: parsed.privateKey,
        publicKey: parsed.publicKey,
        node: parsed.node,
      }
    } catch {
      // 损坏等同未配对：带着半个凭据继续，等于让一条无法验签的连接看起来还活着。
      return null
    }
  }

  public async save(credentials: RemoteNodeCredentials): Promise<void> {
    if (!this.#secureStorage.isEncryptionAvailable()) {
      throw new AppError(
        'PERMISSION',
        '系统安全存储不可用，拒绝以明文保存远程节点私钥；请先配置系统钥匙串后重新配对。'
      )
    }
    const payload = JSON.stringify({
      schemaVersion: 1 as const,
      clientId: credentials.clientId,
      privateKey: credentials.privateKey,
      publicKey: credentials.publicKey,
      node: credentials.node,
    })
    await writeFileAtomically(this.#path, this.#secureStorage.encryptString(payload), {
      mode: 0o600,
    })
  }

  public async clear(): Promise<void> {
    await rm(this.#path, { force: true })
  }
}
