import type { DesktopUpdateState, DesktopUpdateChannel } from '@velaros/ipc'
import { CancellationToken } from 'electron-updater'
import { UpdateLifecycle, type HostUpdater } from '@velaros-ai/host-runtime/UpdateLifecycle'
import { isEmpty, Log } from '@velaros-ai/velaros/core'
import { userFacingError } from '@shared/UserFacingError'
import { selectCoreMetadata } from '../../domain/rules/CoreUpdateMetadata'
import { releaseForProfile, validateReleaseCatalog } from '../../domain/rules/UpdatesRules'
import type {
  CurrentSoftwareReleaseArtifact,
  DesktopUpdateListener,
  DesktopUpdatePreferences,
  DesktopUpdateProfile,
  DesktopUpdateTarget,
  ResolvedSoftwareReleaseCatalog,
  SoftwareReleaseDownload,
} from '../../domain/types/UpdatesTypes'
import type { UpdateDownloadCache } from '@velaros-ai/host-runtime/UpdateDownloadCache'

import { ReleaseFeedServer } from './ReleaseFeedServer'
export interface SoftwareReleaseSource {
  openSoftwareReleaseEvents?(
    channel: string,
    signal: AbortSignal,
    profile?: DesktopUpdateProfile
  ): Promise<Response>
  getCurrentSoftwareReleases(input: {
    readonly channel: string
    readonly platform: NodeJS.Platform
    readonly arch: string
    readonly profile?: DesktopUpdateProfile
  }): Promise<ResolvedSoftwareReleaseCatalog>

  fetchSoftwareReleaseArtifact(
    input: SoftwareReleaseDownload,
    init?: RequestInit
  ): Promise<Response>
}

interface DesktopUpdateServiceOptions extends DesktopUpdateTarget {
  readonly currentVersion: string
  readonly isPackaged: boolean
  readonly releases: SoftwareReleaseSource
  readonly updater: HostUpdater
  readonly onMacInstallReady?: (listener: () => void) => () => void
  readonly downloadCache?: UpdateDownloadCache
  readonly profile?: DesktopUpdateProfile
  readonly canReuseSeed?: (id: string) => Promise<boolean>
  readonly isWifi?: () => Promise<boolean>
  readonly preferences?: DesktopUpdatePreferences
}

/** 主进程唯一的更新状态机，借用组合根提供的 Electron 更新器。 */
export interface DesktopUpdateServiceApi {
  getState(): DesktopUpdateState
  subscribe(listener: DesktopUpdateListener): () => void
  start(): void
  wake(): void
  reconnect(): void
  checkForUpdates(): Promise<DesktopUpdateState>
  setChannel(channel: DesktopUpdateChannel): Promise<DesktopUpdateState>
  downloadUpdate(): Promise<DesktopUpdateState>
  pauseUpdate(): Promise<DesktopUpdateState>
  restartToUpdate(): void | Promise<void>
  dispose(): Promise<void>
}

export class DesktopUpdateService
  extends UpdateLifecycle<
    DesktopUpdateChannel,
    CurrentSoftwareReleaseArtifact,
    ResolvedSoftwareReleaseCatalog
  >
  implements DesktopUpdateServiceApi
{
  public constructor(options: DesktopUpdateServiceOptions) {
    const { releases, profile } = options
    let fallbackChannel = options.channel
    const fallbackPreferences: DesktopUpdatePreferences = {
      get channel() {
        return fallbackChannel
      },
      automaticDownloads: true,
      setChannel(next: DesktopUpdateChannel) {
        fallbackChannel = next
      },
    }
    const available = async (id: string) => {
      try {
        return (await options.canReuseSeed?.(id)) ?? false
      } catch (error) {
        Log.tag('DesktopUpdateService').caught('Runtime seed unavailable for core update', error)
        return false
      }
    }
    super({
      ...options,
      preferences: options.preferences ?? fallbackPreferences,
      createCancellation: () => new CancellationToken(),
      closedError: () =>
        userFacingError('UNAVAILABLE', 'Desktop update service has been disposed.', {
          key: 'errors.desktopUpdate.closed',
        }),
      openEvents: releases.openSoftwareReleaseEvents
        ? (channel, signal) => releases.openSoftwareReleaseEvents!(channel, signal, profile)
        : undefined,
      loadRelease: async (target) => {
        const request = { ...target, ...(profile ? { profile } : {}) }
        const release = releaseForProfile(
          await releases.getCurrentSoftwareReleases(request),
          profile
        )
        if (!isEmpty(release.catalog.artifacts)) validateReleaseCatalog(release, target)
        return release
      },
      fetchArtifact: (release, artifact, init) =>
        releases.fetchSoftwareReleaseArtifact({ baseUrl: release.baseUrl, artifact }, init),
      createFeed: (release, ...args) => new ReleaseFeedServer(releases, release, ...args),
      isCoreArtifact: (artifact) => artifact.fileName.startsWith('VelarOS-Core-'),
      selectMetadata: profile
        ? async (bytes, release, fullOnly) => {
            const choice = await selectCoreMetadata(
              bytes,
              release.catalog.artifacts,
              profile,
              async (id) => !fullOnly && available(id)
            )
            const { fileName, seedId, reuse } = choice
            return {
              bytes: choice.bytes,
              core:
                fileName && seedId
                  ? { fileName, reuse, available: () => available(seedId) }
                  : undefined,
            }
          }
        : undefined,
    })
  }

  public override setChannel(channel: DesktopUpdateChannel) {
    return super.setChannel(channel)
  }
}
