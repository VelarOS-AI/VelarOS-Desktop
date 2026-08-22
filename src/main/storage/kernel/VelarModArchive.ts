import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, posix } from 'node:path'

import {
  parseAgentModManifest,
} from '@velaros-ai/agent/protocol'
import { isArray, isPlainObject, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  parseVelarosModEnvelope,
  VelarosModManifestFileName,
} from '@velaros-ai/kernel/contracts/protocol'
import JSZip, { type JSZipObject } from 'jszip'

import type {
  SystemInstallScannedModArchiveRequest,
  SystemModArchiveFinding,
  SystemModArchiveScanReport,
} from '@velaros/ipc'

import {
  getModPermissionDescriptor,
  type ModPermissionDescriptor,
} from '../../kernel/ModPermissionBroker'

import {
  computeModArtifactDigest,
  type ModArtifactEntry,
  ModSignatureFileName,
  parseModSignatureFile,
  verifyModSignature,
} from './ModSignature'

const VelarModArchiveExtension = '.velarmod'

const MaxArchiveBytes = 32 * 1024 * 1024
const MaxExpandedBytes = 128 * 1024 * 1024
const MaxManifestBytes = 256 * 1024
const MaxFileCount = 512
const MaxPathLength = 240
const MaxPathDepth = 8
const MaxCompressionRatio = 100
const ScanSessionTtlMs = 10 * 60 * 1000

interface ZipSizeData {
  compressedSize?: number
  uncompressedSize?: number
}

interface ScannedArchive {
  report: SystemModArchiveScanReport
  path: string
  entries: readonly ModArtifactEntry[]
  manifest: Record<string, unknown>
}

interface ScanSession extends ScannedArchive {
  expiresAt: number
}

interface PreparedVelarModInstall {
  report: SystemModArchiveScanReport
  stagingDirectory: string
  grantedPermissions: readonly string[]
  cleanup(): Promise<void>
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0
    if (codePoint <= 0x1f || codePoint === 0x7f) return true
  }
  return false
}

function assertArchiveEntryPath(rawPath: string): string {
  if (
    rawPath.startsWith('/') ||
    /^[a-z]:\//iu.test(rawPath) ||
    rawPath.includes('\\') ||
    rawPath.length > MaxPathLength ||
    hasControlCharacter(rawPath)
  ) {
    throw new AppError('SECURITY', `Mod 包包含不安全路径：${JSON.stringify(rawPath)}`)
  }
  const normalized = posix.normalize(rawPath)
  const segments = normalized.split('/')
  if (
    normalized === '.' ||
    normalized.startsWith('../') ||
    segments.includes('..') ||
    segments.length > MaxPathDepth
  ) {
    throw new AppError('SECURITY', `Mod 包路径越界或层级过深：${JSON.stringify(rawPath)}`)
  }
  return normalized.normalize('NFC')
}

function readZipSizes(entry: JSZipObject): { compressed: number; expanded: number } {
  const data = (entry as JSZipObject & { _data?: ZipSizeData })._data
  return {
    compressed: Number(data?.compressedSize ?? 0),
    expanded: Number(data?.uncompressedSize ?? 0),
  }
}

function readText(value: unknown): string {
  return isString(value) ? value.trim() : ''
}

function readAgentMetadata(
  agent: unknown,
  fallbackId: string
): {
  displayName: string
  description: string
  publisher: string
  claimedTrust: string
} {
  if (!isPlainObject(agent))
    return { displayName: fallbackId, description: '', publisher: '', claimedTrust: '' }
  return {
    displayName: readText(agent.displayName) || fallbackId,
    description: readText(agent.description),
    publisher: readText(agent.publisher),
    claimedTrust: readText(agent.trust),
  }
}

function countContributions(agent: unknown): Readonly<Record<string, number>> {
  if (!isPlainObject(agent) || !isPlainObject(agent.contributes)) return {}
  return Object.fromEntries(
    Object.entries(agent.contributes)
      .filter(([, entries]) => isArray(entries) && entries.length > 0)
      .map(([axis, entries]) => [axis, (entries as readonly unknown[]).length])
  )
}

function toPermissionReport(permission: ModPermissionDescriptor) {
  return {
    id: permission.id,
    label: permission.label,
    description: permission.description,
    risk: permission.risk,
  } as const
}

/**
 * `.velarmod` 安全扫描与一次性安装票据 owner。
 *
 * 扫描票据绑定绝对路径、整包 SHA-256 和十分钟 TTL；确认安装时会重新读取并扫描实物，防止用户
 * 看完 A 的权限清单后路径上的文件被替换成 B。解压只发生在全部门通过后，并且只写扫描过的路径。
 */
export class VelarModArchiveImporter {
  private readonly sessions = new Map<string, ScanSession>()

  public async scan(path: string): Promise<SystemModArchiveScanReport> {
    const scanned = await this.inspect(path)
    this.evictExpired()
    this.sessions.set(scanned.report.scanId, {
      ...scanned,
      expiresAt: Date.now() + ScanSessionTtlMs,
    })
    return scanned.report
  }

  public async prepareInstall(
    request: SystemInstallScannedModArchiveRequest
  ): Promise<PreparedVelarModInstall> {
    this.evictExpired()
    const session = this.sessions.get(request.scanId)
    if (!session) {
      throw new AppError('VALIDATION', 'Mod 扫描结果已过期，请重新选择并扫描安装包。')
    }
    if (session.report.digest !== request.digest) {
      throw new AppError('SECURITY', 'Mod 安装确认与扫描摘要不一致，请重新扫描。')
    }
    if (!session.report.installable) {
      throw new AppError('SECURITY', 'Mod 包存在阻断项，不能安装。')
    }

    const rescanned = await this.inspect(session.path)
    if (
      rescanned.report.digest !== session.report.digest ||
      rescanned.report.mod.id !== session.report.mod.id ||
      rescanned.report.mod.version !== session.report.mod.version
    ) {
      this.sessions.delete(request.scanId)
      throw new AppError('SECURITY', 'Mod 包在确认期间发生变化，请重新扫描。')
    }

    const declared = new Set(session.report.permissions.map((permission) => permission.id))
    const grantedPermissions = [...new Set(request.grantedPermissions.map((value) => value.trim()))]
    const invalid = grantedPermissions.filter((permission) => !declared.has(permission))
    if (invalid.length > 0) {
      throw new AppError('SECURITY', `批准列表包含 Mod 未声明的权限：${invalid.join(', ')}`)
    }
    if (session.report.trust.kind === 'user-imported' && request.trustConfirmed !== true) {
      throw new AppError('SECURITY', '导入未签名外部 Mod 前必须明确确认信任其来源。')
    }

    const stagingDirectory = await mkdtemp(join(tmpdir(), 'velaros-mod-import-'))
    try {
      for (const entry of rescanned.entries) {
        const destination = join(stagingDirectory, ...entry.path.split('/'))
        await mkdir(join(destination, '..'), { recursive: true })
        await writeFile(destination, entry.bytes)
      }
      // 未签名包不能靠自报 trust 取得高信任；把宿主章写进真正交给 Loader 的 manifest。
      if (rescanned.report.trust.kind === 'user-imported') {
        const stamped = {
          ...rescanned.manifest,
          ...(isPlainObject(rescanned.manifest.agent)
            ? { agent: { ...rescanned.manifest.agent, trust: 'local-dev' } }
            : {}),
        }
        await writeFile(
          join(stagingDirectory, VelarosModManifestFileName),
          `${JSON.stringify(stamped, null, 2)}\n`,
          'utf8'
        )
      }
    } catch (error) {
      await rm(stagingDirectory, { recursive: true, force: true })
      throw error
    }

    this.sessions.delete(request.scanId)
    return {
      report: session.report,
      stagingDirectory,
      grantedPermissions,
      cleanup: () => rm(stagingDirectory, { recursive: true, force: true }),
    }
  }

  private async inspect(path: string): Promise<ScannedArchive> {
    if (extname(path).toLowerCase() !== VelarModArchiveExtension) {
      throw new AppError('VALIDATION', `Mod 安装包必须使用 ${VelarModArchiveExtension} 格式。`)
    }
    const fileStat = await stat(path)
    if (!fileStat.isFile()) throw new AppError('VALIDATION', '选择的 Mod 安装包不是文件。')
    if (fileStat.size <= 0 || fileStat.size > MaxArchiveBytes) {
      throw new AppError('VALIDATION', `Mod 安装包大小必须在 1 B 到 ${MaxArchiveBytes} B 之间。`)
    }

    const archiveBytes = await readFile(path)
    if (archiveBytes[0] !== 0x50 || archiveBytes[1] !== 0x4b) {
      throw new AppError('VALIDATION', '文件扩展名是 .velarmod，但内容不是受支持的 ZIP 容器。')
    }
    const archiveDigest = createHash('sha256').update(archiveBytes).digest('base64url')
    let zip: JSZip
    try {
      zip = await JSZip.loadAsync(archiveBytes, { checkCRC32: true, createFolders: false })
    } catch (error) {
      throw new AppError('SECURITY', 'Mod 压缩包损坏、加密或无法通过 CRC 校验。', error)
    }

    const zipEntries = Object.values(zip.files)
    for (const entry of zipEntries) {
      const unixMode = entry.unixPermissions
      if (typeof unixMode === 'number' && (unixMode & 0o170000) === 0o120000) {
        throw new AppError(
          'SECURITY',
          `Mod 包不能包含符号链接：${entry.unsafeOriginalName ?? entry.name}`
        )
      }
    }
    const files = zipEntries.filter((entry) => !entry.dir)
    if (files.length === 0 || files.length > MaxFileCount) {
      throw new AppError('SECURITY', `Mod 包文件数量必须在 1 到 ${MaxFileCount} 之间。`)
    }

    let expandedBytes = 0
    const paths = new Set<string>()
    const entries: ModArtifactEntry[] = []
    for (const file of files) {
      // JSZip 会把 `../` 清洗后放进 name；安全判定必须读保留的原始中央目录名。
      const originalPath = (file as JSZipObject & { unsafeOriginalName?: string })
        .unsafeOriginalName
      const safePath = assertArchiveEntryPath(originalPath ?? file.name)
      const foldedPath = safePath.toLocaleLowerCase('en-US')
      if (paths.has(foldedPath)) {
        throw new AppError('SECURITY', `Mod 包包含大小写或规范化后重复的路径：${safePath}`)
      }
      paths.add(foldedPath)

      const sizes = readZipSizes(file)
      if (expandedBytes + sizes.expanded > MaxExpandedBytes) {
        throw new AppError('SECURITY', `Mod 解压后超过 ${MaxExpandedBytes} B 上限。`)
      }
      if (
        sizes.expanded > 1024 * 1024 &&
        sizes.compressed > 0 &&
        sizes.expanded / sizes.compressed > MaxCompressionRatio
      ) {
        throw new AppError('SECURITY', `Mod 包文件压缩比异常：${safePath}`)
      }
      const bytes = await file.async('nodebuffer')
      if (bytes.byteLength !== sizes.expanded) {
        throw new AppError('SECURITY', `Mod 包文件长度与目录记录不一致：${safePath}`)
      }
      expandedBytes += bytes.byteLength
      if (expandedBytes > MaxExpandedBytes) {
        throw new AppError('SECURITY', `Mod 解压后超过 ${MaxExpandedBytes} B 上限。`)
      }
      entries.push({ path: safePath, bytes })
    }

    const manifestEntry = entries.find((entry) => entry.path === VelarosModManifestFileName)
    if (!manifestEntry) {
      throw new AppError('VALIDATION', `Mod 包根目录缺少 ${VelarosModManifestFileName}。`)
    }
    if (manifestEntry.bytes.byteLength > MaxManifestBytes) {
      throw new AppError('SECURITY', `Mod manifest 超过 ${MaxManifestBytes} B 上限。`)
    }

    let manifest: unknown
    try {
      manifest = JSON.parse(manifestEntry.bytes.toString('utf8'))
    } catch (error) {
      throw new AppError('VALIDATION', `${VelarosModManifestFileName} 不是合法 JSON。`, error)
    }
    const parsedEnvelope = parseVelarosModEnvelope(manifest, { origin: path })
    if (!parsedEnvelope.ok) {
      throw new AppError(
        'VALIDATION',
        parsedEnvelope.diagnostics
          .map((diagnostic) => `${diagnostic.path ?? '<root>'}: ${diagnostic.message}`)
          .join('; ')
      )
    }
    if (!isPlainObject(manifest)) throw new AppError('VALIDATION', 'Mod manifest 根必须是对象。')

    const { module, agent } = parsedEnvelope.envelope
    const findings: SystemModArchiveFinding[] = []
    if (agent !== undefined) {
      const parsedAgent = parseAgentModManifest(agent, { origin: path })
      if (!parsedAgent.ok) {
        throw new AppError(
          'VALIDATION',
          parsedAgent.diagnostics
            .map((diagnostic) => `${diagnostic.path ?? '<root>'}: ${diagnostic.message}`)
            .join('; ')
        )
      }
      if (
        parsedAgent.manifest.permissions &&
        JSON.stringify([...parsedAgent.manifest.permissions].sort()) !==
          JSON.stringify([...module.permissions].sort())
      ) {
        findings.push({
          severity: 'warning',
          code: 'permissions.metadata-mismatch',
          message:
            'agent.permissions 与 module.permissions 不一致；授权以 module.permissions 为准。',
        })
      }
    }

    const declaredPermissions = [...new Set(module.permissions)]
    if (declaredPermissions.length !== module.permissions.length) {
      findings.push({
        severity: 'blocking',
        code: 'permissions.duplicate',
        message: 'module.permissions 包含重复权限位，请由发布方修正 manifest。',
      })
    }
    const permissions = declaredPermissions.map((permission) =>
      getModPermissionDescriptor(permission)
    )
    const unknownPermissions = declaredPermissions.filter((_, index) => !permissions[index])
    for (const permission of unknownPermissions) {
      findings.push({
        severity: 'blocking',
        code: 'permissions.unknown',
        message: `宿主尚未公开权限「${permission}」，不能批准或安装。`,
      })
    }

    const metadata = readAgentMetadata(agent, module.id)
    let signatureKeyId: string | null = null
    const signatureEntry = entries.find((entry) => entry.path === ModSignatureFileName)
    if (signatureEntry) {
      let signatureRaw: unknown
      try {
        signatureRaw = JSON.parse(signatureEntry.bytes.toString('utf8'))
      } catch {
        signatureRaw = null
      }
      const signature = parseModSignatureFile(signatureRaw)
      if (!signature) {
        findings.push({
          severity: 'blocking',
          code: 'signature.invalid-shape',
          message: `${ModSignatureFileName} 形态非法。`,
        })
      } else {
        const verdict = verifyModSignature({
          signature,
          expectedModId: module.id,
          expectedVersion: module.version,
          artifactDigest: computeModArtifactDigest(entries),
        })
        if (verdict.ok && metadata.claimedTrust === 'marketplace-signed') {
          signatureKeyId = verdict.keyId
        } else if (verdict.ok) {
          findings.push({
            severity: 'blocking',
            code: 'signature.trust-mismatch',
            message: '包内签名有效，但 manifest 未声明 marketplace-signed；请由发布方重新构建。',
          })
        } else {
          findings.push({
            severity: 'blocking',
            code: 'signature.invalid',
            message: verdict.reason,
          })
        }
      }
    } else if (metadata.claimedTrust === 'marketplace-signed') {
      findings.push({
        severity: 'blocking',
        code: 'signature.missing',
        message: 'Mod 声明来自已签名市场，但包内缺少签名。',
      })
    } else {
      findings.push({
        severity: 'warning',
        code: 'trust.user-imported',
        message: '这是未签名的外部 Mod；只有你信任其来源时才应继续。',
      })
    }

    const nativeExtensions = new Set(['.node', '.dll', '.dylib', '.so', '.exe'])
    if (entries.some((entry) => nativeExtensions.has(extname(entry.path).toLowerCase()))) {
      findings.push({
        severity: 'warning',
        code: 'payload.native-code',
        message: '包内含原生可执行文件；当前外部 Mod 运行时不会直接加载，仍请确认来源。',
      })
    }

    const report: SystemModArchiveScanReport = {
      scanId: randomUUID(),
      digest: archiveDigest,
      fileName: basename(path),
      archiveBytes: archiveBytes.byteLength,
      expandedBytes,
      fileCount: entries.length,
      mod: {
        id: module.id,
        version: module.version,
        displayName: metadata.displayName,
        description: metadata.description,
        publisher: metadata.publisher,
      },
      trust: signatureKeyId
        ? {
            kind: 'marketplace-signed',
            label: 'VelarOS 签名来源',
            signatureKeyId,
          }
        : { kind: 'user-imported', label: '用户导入 · 未签名', signatureKeyId: null },
      permissions: permissions
        .filter((permission): permission is ModPermissionDescriptor => !!permission)
        .map(toPermissionReport),
      contributions: countContributions(agent),
      findings,
      installable: !findings.some((finding) => finding.severity === 'blocking'),
    }
    return { report, path, entries, manifest }
  }

  private evictExpired(): void {
    const now = Date.now()
    for (const [scanId, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(scanId)
    }
  }
}
