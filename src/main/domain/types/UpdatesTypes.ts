import type { DesktopUpdateChannel, DesktopUpdatePolicy, DesktopUpdateState } from '@velaros/ipc'

type SoftwareReleaseArtifactRole = 'installer' | 'update-package' | 'update-metadata'

type SoftwareReleaseSignatureStatus = 'unsigned' | 'signed' | 'notarized' | 'verified'

export type DesktopUpdateProfile = 'lite' | 'pro'

export interface CurrentSoftwareReleaseArtifact {
  readonly id: string
  readonly softwareProduct: 'desktop' | 'desktop-lite'
  readonly artifactRole: SoftwareReleaseArtifactRole
  readonly format: string
  readonly version: string
  readonly channel: string
  readonly platform: string
  readonly arch: string
  readonly fileName: string
  readonly sha256: string
  readonly sizeBytes: number
  readonly signatureStatus: SoftwareReleaseSignatureStatus
  readonly attestationVerified: boolean
  readonly isCurrent: boolean
  readonly downloadPath: string
}

export interface SoftwareReleaseDownload {
  readonly baseUrl: string
  readonly artifact: CurrentSoftwareReleaseArtifact
}

export interface CurrentSoftwareReleaseCatalog {
  readonly product: 'desktop'
  readonly profile?: DesktopUpdateProfile
  readonly channel: string
  readonly updatePolicy: DesktopUpdatePolicy
  readonly artifacts: readonly CurrentSoftwareReleaseArtifact[]
}

export interface ResolvedSoftwareReleaseCatalog {
  readonly baseUrl: string
  readonly catalog: CurrentSoftwareReleaseCatalog
}

export interface DesktopUpdateTarget {
  readonly channel: DesktopUpdateChannel
  readonly platform: NodeJS.Platform
  readonly arch: string
}
export type DesktopUpdateListener = (state: DesktopUpdateState) => void

/** 更新生命周期读取的偏好；主进程用持久化存储实现，测试可用内存实现。 */
export interface DesktopUpdatePreferences {
  readonly channel: DesktopUpdateChannel
  readonly automaticDownloads: boolean
  setChannel?(channel: DesktopUpdateChannel): void
  setAutomaticDownloads?(enabled: boolean): void
}
