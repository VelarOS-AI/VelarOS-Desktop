import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { describe, test } from 'node:test'

import type { AppUpdater, UpdateCheckResult, UpdateInfo } from 'electron-updater'


import { DesktopUpdateService } from '../../../../../src/main/updates/DesktopUpdateService'
import type {
  CurrentSoftwareReleaseArtifact,
  ResolvedSoftwareReleaseCatalog,
  SoftwareReleaseSource,
} from '../../../../../src/main/updates/ReleaseSource'

class FakeUpdater extends EventEmitter {
  public autoDownload = true
  public autoInstallOnAppQuit = false
  public autoRunAppAfterInstall = false
  public disableDifferentialDownload = false
  public allowPrerelease = false
  public logger: unknown = null
  public feedUrl = ''
  public metadata = ''
  public restartArguments: readonly boolean[] | null = null
  public downloadCalls = 0

  public setFeedURL(options: { url: string }): void {
    this.feedUrl = options.url
  }

  public async checkForUpdates(): Promise<UpdateCheckResult> {
    const response = await fetch(`${this.feedUrl}latest-mac.yml`)
    assert.equal(response.status, 200)
    this.metadata = await response.text()
    const updateInfo = this.updateInfo()
    this.emit('update-available', updateInfo)
    return {
      isUpdateAvailable: true,
      updateInfo,
      versionInfo: updateInfo,
      downloadPromise: null,
    }
  }

  public async downloadUpdate(): Promise<string[]> {
    this.downloadCalls += 1
    const response = await fetch(`${this.feedUrl}VelarOS-0.1.9-arm64-mac.zip`)
    assert.equal(response.status, 200)
    const body = Buffer.from(await response.arrayBuffer())
    this.emit('download-progress', {
      percent: 100,
      transferred: body.byteLength,
      total: body.byteLength,
      bytesPerSecond: body.byteLength,
      delta: body.byteLength,
    })
    this.emit('update-downloaded', { ...this.updateInfo(), downloadedFile: '/tmp/update.zip' })
    return ['/tmp/update.zip']
  }

  public quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void {
    this.restartArguments = [isSilent, isForceRunAfter]
  }

  private updateInfo(): UpdateInfo {
    return {
      version: '0.1.9',
      files: [
        {
          url: 'VelarOS-0.1.9-arm64-mac.zip',
          sha512: 'test',
          size: 7,
        },
      ],
      path: 'VelarOS-0.1.9-arm64-mac.zip',
      sha512: 'test',
      releaseDate: '2026-07-15T00:00:00.000Z',
    }
  }
}

function artifact(
  input: Pick<CurrentSoftwareReleaseArtifact, 'artifactRole' | 'fileName' | 'format'>,
  body: Uint8Array,
  channel = 'stable'
): CurrentSoftwareReleaseArtifact {
  return {
    id: input.fileName,
    softwareProduct: 'desktop',
    artifactRole: input.artifactRole,
    format: input.format,
    version: '0.1.9',
    channel,
    platform: 'darwin',
    arch: 'arm64',
    fileName: input.fileName,
    sha256: createHash('sha256').update(body).digest('hex'),
    sizeBytes: body.byteLength,
    signatureStatus: input.format === 'zip' ? 'notarized' : 'verified',
    attestationVerified: true,
    isCurrent: true,
    downloadPath: `/v1/releases/download/${encodeURIComponent(input.fileName)}`,
  }
}

function createReleaseSource(
  options: {
    unsignedMetadata?: boolean
    unattested?: boolean
    channel?: 'stable' | 'canary'
    updatePolicy?: 'optional' | 'required'
  } = {}
): {
  readonly source: SoftwareReleaseSource
  readonly catalog: ResolvedSoftwareReleaseCatalog
  readonly requestedChannels: string[]
} {
  const channel = options.channel ?? 'stable'
  const metadata = Buffer.from(
    [
      'version: 0.1.9',
      'files:',
      '  - url: VelarOS-0.1.9-arm64-mac.zip',
      '    sha512: test',
      '    size: 7',
      'path: VelarOS-0.1.9-arm64-mac.zip',
      'sha512: test',
      '',
    ].join('\n')
  )
  const updatePackage = Buffer.from('package')
  const metadataArtifact = artifact(
    { artifactRole: 'update-metadata', fileName: 'latest-mac-0.1.9.yml', format: 'yml' },
    metadata,
    channel
  )
  const packageArtifact = artifact(
    {
      artifactRole: 'update-package',
      fileName: 'VelarOS-0.1.9-arm64-mac.zip',
      format: 'zip',
    },
    updatePackage,
    channel
  )
  const artifacts = [
    options.unsignedMetadata
      ? { ...metadataArtifact, signatureStatus: 'unsigned' as const }
      : metadataArtifact,
    packageArtifact,
  ].map((entry) => (options.unattested ? { ...entry, attestationVerified: false } : entry))
  const catalog = {
    baseUrl: 'https://updates.example.com/api',
    catalog: {
      product: 'desktop',
      channel,
      updatePolicy: options.updatePolicy ?? 'optional',
      artifacts,
    },
  } satisfies ResolvedSoftwareReleaseCatalog
  const bodies = new Map([
    [metadataArtifact.downloadPath, metadata],
    [packageArtifact.downloadPath, updatePackage],
  ])
  const requestedChannels: string[] = []
  const source: SoftwareReleaseSource = {
    getCurrentSoftwareReleases: async (request) => {
      requestedChannels.push(request.channel)
      return catalog
    },
    fetchSoftwareReleaseArtifact: async ({ downloadPath }) => {
      const body = bodies.get(downloadPath)
      assert.ok(body)
      return new Response(body)
    },
  }
  return { source, catalog, requestedChannels }
}

void describe('DesktopUpdateService', () => {
  void test('checks, downloads in the background, and enables immediate restart', async () => {
    const { source } = createReleaseSource()
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService(source, updater as unknown as AppUpdater, {
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })

    assert.equal((await service.checkForUpdates()).phase, 'available')
    assert.equal(updater.downloadCalls, 0)
    assert.match(updater.metadata, /version: 0\.1\.9/u)
    assert.equal((await service.downloadUpdate()).phase, 'downloaded')
    service.restartToUpdate()
    assert.deepEqual(updater.restartArguments, [true, true])
    await service.dispose()
  })

  void test('automatically downloads an update marked as required by the release catalog', async () => {
    const { source } = createReleaseSource({ updatePolicy: 'required' })
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService(source, updater as unknown as AppUpdater, {
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })
    const downloaded = new Promise<void>((resolve) => {
      const unsubscribe = service.subscribe((state) => {
        if (state.phase !== 'downloaded') return
        unsubscribe()
        resolve()
      })
    })

    const checked = await service.checkForUpdates()
    assert.equal(checked.updatePolicy, 'required')
    assert.equal(updater.downloadCalls, 1)
    await downloaded
    assert.equal(service.getState().phase, 'downloaded')
    await service.dispose()
  })

  void test('rejects an unsigned stable metadata artifact before updater access', async () => {
    const { source } = createReleaseSource({ unsignedMetadata: true })
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService(source, updater as unknown as AppUpdater, {
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })

    await assert.rejects(service.checkForUpdates(), /完整性校验/u)
    assert.equal(service.getState().phase, 'error')
    assert.equal(updater.feedUrl, '')
    await service.dispose()
  })

  void test('keeps a preview installation on its embedded channel', async () => {
    const { source, requestedChannels } = createReleaseSource({
      channel: 'canary',
      unsignedMetadata: true,
      unattested: true,
    })
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService(source, updater as unknown as AppUpdater, {
      channel: 'canary',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })

    const state = await service.checkForUpdates()
    assert.equal(state.channel, 'canary')
    assert.equal(state.phase, 'available')
    assert.deepEqual(requestedChannels, ['canary'])
    assert.equal(updater.allowPrerelease, true)
    await service.dispose()
  })
})
