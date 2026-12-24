import type { DesktopUpdateChannel } from '@velaros/ipc'
import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { EmptyArgsSchema } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import type {
  CurrentSoftwareReleaseArtifact,
  DesktopUpdateProfile,
  DesktopUpdateTarget,
  ResolvedSoftwareReleaseCatalog,
} from '../types/UpdatesTypes'

/** 当前安装平台要求的更新元数据与包格式。 */
export function expectedUpdateFiles(platform: string): Nullable<{
  readonly metadata: string
  readonly packageFormat: string
}> {
  switch (platform) {
    case 'darwin':
      return { metadata: 'latest-mac.yml', packageFormat: 'zip' }
    case 'win32':
      return { metadata: 'latest.yml', packageFormat: 'zip' }
    case 'linux':
      return { metadata: 'latest-linux.yml', packageFormat: 'appimage' }
    default:
      return null
  }
}

/** Cloud 的 current 已按请求规格分开。未声明规格的历史 Desktop 目录属于 Pro。 */
export function releaseForProfile(
  releases: ResolvedSoftwareReleaseCatalog,
  profile?: DesktopUpdateProfile
): ResolvedSoftwareReleaseCatalog {
  if ((releases.catalog.profile ?? 'pro') === (profile ?? 'pro')) return releases
  return { ...releases, catalog: { ...releases.catalog, artifacts: [] } }
}

export function matchesReleaseProfile(
  artifact: CurrentSoftwareReleaseArtifact,
  profile: DesktopUpdateProfile
): boolean {
  if (artifact.softwareProduct !== (profile === 'lite' ? 'desktop-lite' : 'desktop')) return false
  const edition =
    /^(?:VelarOS-(?:Setup-|Core-)?|latest-(?:(?:mac|linux)-)?(?:Core-)?)(Lite|Pro)-/u.exec(
      artifact.fileName
    )?.[1]
  return !edition || edition.toLowerCase() === profile
}

/** Windows 和 macOS 从完整 ZIP 交接安装，Linux 的完整 AppImage 同时是安装介质。 */
export function isCompleteUpdatePackage(artifact: CurrentSoftwareReleaseArtifact): boolean {
  return (
    !artifact.fileName.startsWith('VelarOS-Core-') &&
    artifact.artifactRole === (artifact.platform === 'linux' ? 'installer' : 'update-package') &&
    artifact.format === expectedUpdateFiles(artifact.platform)?.packageFormat
  )
}

function permitsUnsignedNativeFile(artifact: CurrentSoftwareReleaseArtifact): boolean {
  const { platform, arch, artifactRole, format } = artifact
  if (arch !== 'x64' || (platform !== 'win32' && platform !== 'linux')) return false
  switch (artifactRole) {
    case 'installer':
      return format === (platform === 'linux' ? 'appimage' : 'exe')
    case 'update-package':
      return format === (platform === 'linux' ? 'appimage' : 'zip')
    case 'update-metadata':
      return format === 'yml' || (platform === 'win32' && format === 'blockmap')
    default:
      return false
  }
}

/** 校验 Cloud 目录的通道、平台、版本与签名约束。 */
export function validateReleaseCatalog(
  releases: ResolvedSoftwareReleaseCatalog,
  target: DesktopUpdateTarget
): void {
  const profile = releases.catalog.profile ?? 'pro'
  if (
    !expectedUpdateFiles(target.platform) ||
    releases.catalog.product !== 'desktop' ||
    (profile !== 'pro' && profile !== 'lite') ||
    releases.catalog.channel !== target.channel ||
    (releases.catalog.updatePolicy !== 'optional' && releases.catalog.updatePolicy !== 'required')
  ) {
    throw new AppError('SECURITY', 'Desktop 更新目录与请求通道不一致。')
  }
  const fileNames = new Set<string>()
  const versions = new Set<string>()
  for (const artifact of releases.catalog.artifacts) {
    if (
      artifact.channel !== target.channel ||
      artifact.platform !== target.platform ||
      artifact.arch !== target.arch ||
      !artifact.isCurrent ||
      !matchesReleaseProfile(artifact, profile) ||
      (target.channel === 'stable' &&
        (!artifact.attestationVerified ||
          (artifact.signatureStatus !== 'signed' &&
            artifact.signatureStatus !== 'notarized' &&
            artifact.signatureStatus !== 'verified' &&
            !(artifact.signatureStatus === 'unsigned' && permitsUnsignedNativeFile(artifact))))) ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(artifact.fileName) ||
      !/^[a-f0-9]{64}$/u.test(artifact.sha256) ||
      !Number.isSafeInteger(artifact.sizeBytes) ||
      artifact.sizeBytes <= 0 ||
      fileNames.has(artifact.fileName)
    ) {
      throw new AppError('SECURITY', 'Desktop 更新目录未通过完整性校验。')
    }
    fileNames.add(artifact.fileName)
    versions.add(artifact.version)
  }
  if (versions.size !== 1) {
    throw new AppError('SECURITY', 'Desktop 更新目录包含不一致的版本。')
  }
  const metadata = releases.catalog.artifacts.filter(
    (artifact) => artifact.artifactRole === 'update-metadata' && artifact.format === 'yml'
  )
  const hasPackage = releases.catalog.artifacts.some(isCompleteUpdatePackage)
  if (metadata.length !== 1 || !hasPackage) {
    throw new AppError('SECURITY', 'Desktop 更新目录缺少当前平台的更新元数据或安装包。')
  }
}

/** 仅允许已核验的当前稳定版通过固定公开发行库恢复下载。 */
export function recoveryAssetUrl(artifact: CurrentSoftwareReleaseArtifact): Nullable<string> {
  if (
    artifact.channel !== 'stable' ||
    (artifact.softwareProduct !== 'desktop' && artifact.softwareProduct !== 'desktop-lite') ||
    !artifact.isCurrent ||
    !artifact.attestationVerified ||
    !/^\d+\.\d+\.\d+$/u.test(artifact.version) ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(artifact.fileName)
  )
    return null
  return `https://github.com/VelarOS-AI/VelarOS-Releases/releases/download/desktop-v${artifact.version}/${artifact.fileName}`
}

/** 从封闭通道集合读取构建写入的值。 */
export function resolveDesktopUpdateChannel(value: unknown): DesktopUpdateChannel {
  if (value === 'stable' || value === 'canary') return value
  throw new AppError('VALIDATION', `Desktop 安装包包含无效更新通道：${String(value)}`)
}

/** 更新源响应使用的媒体类型。 */
export function releaseContentType(artifact: CurrentSoftwareReleaseArtifact): string {
  switch (artifact.format) {
    case 'yml':
      return 'text/yaml; charset=utf-8'
    case 'zip':
      return 'application/zip'
    default:
      return 'application/octet-stream'
  }
}

export const UpdatesIpcRequestArgSchemas = {
  [IpcChannel.App_CheckForUpdates]: EmptyArgsSchema,
  [IpcChannel.App_DownloadUpdate]: EmptyArgsSchema,
  [IpcChannel.App_PauseUpdate]: EmptyArgsSchema,
  [IpcChannel.App_RestartToUpdate]: EmptyArgsSchema,
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
