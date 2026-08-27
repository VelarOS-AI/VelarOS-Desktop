type SoftwareReleaseArtifactRole = 'installer' | 'update-package' | 'update-metadata'

type SoftwareReleaseSignatureStatus = 'unsigned' | 'signed' | 'notarized' | 'verified'

export interface CurrentSoftwareReleaseArtifact {
  readonly id: string
  readonly softwareProduct: 'desktop'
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

export interface CurrentSoftwareReleaseCatalog {
  readonly product: 'desktop'
  readonly channel: string
  readonly updatePolicy: DesktopUpdatePolicy
  readonly artifacts: readonly CurrentSoftwareReleaseArtifact[]
}

export interface ResolvedSoftwareReleaseCatalog {
  readonly baseUrl: string
  readonly catalog: CurrentSoftwareReleaseCatalog
}

export interface SoftwareReleaseSource {
  getCurrentSoftwareReleases(input: {
    readonly channel: string
    readonly platform: NodeJS.Platform
    readonly arch: string
  }): Promise<ResolvedSoftwareReleaseCatalog>

  fetchSoftwareReleaseArtifact(
    input: Pick<ResolvedSoftwareReleaseCatalog, 'baseUrl'> & {
      readonly downloadPath: string
      readonly channel: string
    },
    init?: RequestInit
  ): Promise<Response>
}
import type { DesktopUpdatePolicy } from '@velaros/ipc'
