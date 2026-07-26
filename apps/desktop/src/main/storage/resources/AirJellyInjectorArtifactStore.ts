import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { isBlank,isString, Log } from '@velaros-ai/core'

import { appResourceRuntime } from '../../resources/AppResourceRuntime'

export interface AirJellyInjectorEncryptionMetadata {
  algorithm: 'aes-256-gcm'
  keyId: string
  ivBase64: string
  authTagBase64: string
  aad: string
  plaintextSha256: string
  ciphertextSha256: string
}

export interface AirJellyInjectorRuntimeSpec {
  packageRoot: string
  manifestPath: string
  encryptedEntryPath: string
  version: string
  encryption: AirJellyInjectorEncryptionMetadata
}

export interface AirJellyInjectorArtifactReader {
  resolve(): Nullable<AirJellyInjectorRuntimeSpec>
  readEncryptedEntry(spec: AirJellyInjectorRuntimeSpec): Promise<Buffer>
}

interface AirJellyInjectorPackageManifest {
  schemaVersion: 1
  id: 'airjelly-injector'
  version: string
  encryptedEntry: string
  encryption: AirJellyInjectorEncryptionMetadata
}

const Sha256Pattern = /^[a-f0-9]{64}$/u
const SafeFileNamePattern = /^[A-Za-z0-9._-]+$/u
const ArtifactStoreLog = Log.tag('AirJellyInjectorArtifactStore')

function readManifest(path: string): Nullable<AirJellyInjectorPackageManifest> {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<AirJellyInjectorPackageManifest>
    const encryption = value.encryption
    if (
      value.schemaVersion !== 1 ||
      value.id !== 'airjelly-injector' ||
      !isString(value.version) ||
      isBlank(value.version.trim()) ||
      !isString(value.encryptedEntry) ||
      !SafeFileNamePattern.test(value.encryptedEntry) ||
      !encryption ||
      encryption.algorithm !== 'aes-256-gcm' ||
      !isString(encryption.keyId) ||
      isBlank(encryption.keyId.trim()) ||
      !isString(encryption.ivBase64) ||
      !isString(encryption.authTagBase64) ||
      !isString(encryption.aad) ||
      !isString(encryption.plaintextSha256) ||
      !Sha256Pattern.test(encryption.plaintextSha256) ||
      !isString(encryption.ciphertextSha256) ||
      !Sha256Pattern.test(encryption.ciphertextSha256)
    )
      return null
    return value as AirJellyInjectorPackageManifest
  } catch (error) {
    // arch-guard:silent-catch-ok 已经 ArtifactStoreLog.debug 记录清单不可读原因
    ArtifactStoreLog.debug('官方插件清单不可读', { path, error })
    return null
  }
}

class AirJellyInjectorArtifactStore implements AirJellyInjectorArtifactReader {
  public resolve(): Nullable<AirJellyInjectorRuntimeSpec> {
    if (appResourceRuntime.isDisabled('airjelly-injector')) return null
    return this.resolveIgnoringDisabled()
  }

  public resolveIgnoringDisabled(): Nullable<AirJellyInjectorRuntimeSpec> {
    for (const root of appResourceRuntime.extraResourceRoots()) {
      const packageRoot = join(root, 'airjelly-injector')
      for (const manifestPath of [
        join(packageRoot, 'runtime', 'plugin.json'),
        join(packageRoot, 'plugin.json'),
      ]) {
        if (!existsSync(manifestPath)) continue
        const manifest = readManifest(manifestPath)
        if (!manifest) continue
        const encryptedEntryPath = join(dirname(manifestPath), manifest.encryptedEntry)
        if (!existsSync(encryptedEntryPath)) continue
        return {
          packageRoot,
          manifestPath,
          encryptedEntryPath,
          version: manifest.version,
          encryption: manifest.encryption,
        }
      }
    }
    return null
  }

  public readEncryptedEntry(spec: AirJellyInjectorRuntimeSpec): Promise<Buffer> {
    return readFile(spec.encryptedEntryPath)
  }
}

export const airJellyInjectorArtifactStore = new AirJellyInjectorArtifactStore()
