import {
  type PreparedVelarModInstall as PlatformPreparedVelarModInstall,
  VelarModArchiveImporter as PlatformVelarModArchiveImporter,
} from '@velaros-ai/agent/mods'
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  SystemInstallScannedModArchiveRequest,
  SystemModArchiveScanReport,
} from '@velaros/ipc'

import { getModPermissionDescriptor } from '../../kernel/ModPermissionBroker'

import {
  computeModArtifactDigest,
  ModSignatureFileName,
  parseModSignatureFile,
  verifyModSignature,
} from './ModSignature'

interface PreparedVelarModInstall {
  report: SystemModArchiveScanReport
  stagingDirectory: string
  grantedPermissions: readonly string[]
  cleanup(): Promise<void>
}

/**
 * Desktop adapter for Platform's standard `.velarmod` scan/trust/install transaction.
 * Desktop owns only its permission catalog, IPC projection, and marketplace trust roots.
 */
export class VelarModArchiveImporter {
  private readonly importer = new PlatformVelarModArchiveImporter({
    resolvePermission: (permission) => toNullable(getModPermissionDescriptor(permission)),
    signatureVerifier: {
      fileName: ModSignatureFileName,
      verify: ({ signature, modId, version, entries }) => {
        const parsed = parseModSignatureFile(signature)
        if (!parsed) return { ok: false, reason: `${ModSignatureFileName} 形态非法。` }
        return verifyModSignature({
          signature: parsed,
          expectedModId: modId,
          expectedVersion: version,
          artifactDigest: computeModArtifactDigest(entries),
        })
      },
    },
  })

  public async scan(path: string): Promise<SystemModArchiveScanReport> {
    try {
      return await this.importer.scan(path)
    } catch (error) {
      this.throwLocalizedError(error)
    }
  }

  public async prepareInstall(
    request: SystemInstallScannedModArchiveRequest,
  ): Promise<PreparedVelarModInstall> {
    try {
      return await this.importer.prepareInstall(request) as
        PlatformPreparedVelarModInstall & PreparedVelarModInstall
    } catch (error) {
      this.throwLocalizedError(error)
    }
  }

  private throwLocalizedError(error: unknown): never {
    const failure = AppError.from(error)
    const message = (() => {
      switch (failure.context.reason) {
        case 'archive.changed':
          return 'Mod 包在确认期间发生变化，请重新扫描。'
        case 'archive.path-escapes-root':
          return 'Mod 包路径越界或层级过深。'
        case 'archive.path-unsafe':
          return 'Mod 包包含不安全路径。'
        case 'permissions.not-declared':
          return '批准列表包含 Mod 未声明的权限。'
        case 'trust.confirmation-required':
          return '导入未签名外部 Mod 前必须明确确认信任其来源。'
        default:
          return null
      }
    }
    )()
    if (message) throw new AppError(failure.code, message, error, failure.context)
    throw error
  }
}
