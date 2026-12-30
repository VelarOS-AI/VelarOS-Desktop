import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, test } from 'node:test'
import { promisify } from 'node:util'

import type { DesktopUpdateState } from '@velaros/ipc'
import type { AppUpdater, CancellationToken, UpdateCheckResult, UpdateInfo } from 'electron-updater'

import type { SoftwareReleaseSource } from '../../../../src/main/application/services/DesktopUpdateService'
import { DesktopUpdateService } from '../../../../src/main/application/services/DesktopUpdateService'
import { ReleaseFeedServer } from '../../../../src/main/application/services/ReleaseFeedServer'
import type {
  CurrentSoftwareReleaseArtifact,
  ResolvedSoftwareReleaseCatalog,
} from '../../../../src/main/domain/types/UpdatesTypes'
import { UpdateDownloadCache } from '@velaros-ai/host-runtime/UpdateDownloadCache'

class FakeUpdater extends EventEmitter {
  public constructor(private readonly platform: 'darwin' | 'win32' = 'darwin') {
    super()
  }

  public autoDownload = true
  public autoInstallOnAppQuit = false
  public autoRunAppAfterInstall = false
  public disableDifferentialDownload = false
  public allowPrerelease = false
  public logger: AppUpdater['logger'] = null
  public feedUrl = ''
  public metadata = ''
  public restartArguments: readonly boolean[] | null = null
  public restartCalls = 0
  public downloadCalls = 0

  public setFeedURL(options: { url: string }): void {
    this.feedUrl = options.url
  }

  public async checkForUpdates(): Promise<UpdateCheckResult> {
    const metadataName = this.platform === 'win32' ? 'latest.yml' : 'latest-mac.yml'
    const response = await fetch(`${this.feedUrl}${metadataName}`)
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
    const response = await fetch(`${this.feedUrl}${this.updateInfo().path}`)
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
    this.restartCalls += 1
    this.restartArguments = [isSilent, isForceRunAfter]
  }

  private updateInfo(): UpdateInfo {
    const packageName =
      this.platform === 'win32' ? 'VelarOS-0.1.9-win-x64.zip' : 'VelarOS-0.1.9-arm64-mac.zip'
    return {
      version: '0.1.9',
      files: [
        {
          url: packageName,
          sha512: 'test',
          size: 7,
        },
      ],
      path: packageName,
      sha512: 'test',
      releaseDate: '2026-07-15T00:00:00.000Z',
    }
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function artifact(
  input: Pick<CurrentSoftwareReleaseArtifact, 'artifactRole' | 'fileName' | 'format'>,
  body: Uint8Array,
  channel = 'stable',
  platform: 'darwin' | 'win32' = 'darwin'
): CurrentSoftwareReleaseArtifact {
  return {
    id: input.fileName,
    softwareProduct: 'desktop',
    artifactRole: input.artifactRole,
    format: input.format,
    version: '0.1.9',
    channel,
    platform,
    arch: platform === 'win32' ? 'x64' : 'arm64',
    fileName: input.fileName,
    sha256: createHash('sha256').update(body).digest('hex'),
    sizeBytes: body.byteLength,
    signatureStatus:
      platform === 'win32' ? 'unsigned' : input.format === 'zip' ? 'notarized' : 'verified',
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
    platform?: 'darwin' | 'win32'
  } = {}
): {
  readonly source: SoftwareReleaseSource
  readonly catalog: ResolvedSoftwareReleaseCatalog
  readonly requestedChannels: string[]
} {
  const channel = options.channel ?? 'stable'
  const platform = options.platform ?? 'darwin'
  const packageName =
    platform === 'win32' ? 'VelarOS-0.1.9-win-x64.zip' : 'VelarOS-0.1.9-arm64-mac.zip'
  const metadata = Buffer.from(
    [
      'version: 0.1.9',
      'files:',
      `  - url: ${packageName}`,
      '    sha512: test',
      '    size: 7',
      `path: ${packageName}`,
      'sha512: test',
      '',
    ].join('\n')
  )
  const updatePackage = Buffer.from('package')
  const metadataArtifact = artifact(
    {
      artifactRole: 'update-metadata',
      fileName: platform === 'win32' ? 'latest-0.1.9.yml' : 'latest-mac-0.1.9.yml',
      format: 'yml',
    },
    metadata,
    channel,
    platform
  )
  const packageArtifact = artifact(
    {
      artifactRole: 'update-package',
      fileName: packageName,
      format: 'zip',
    },
    updatePackage,
    channel,
    platform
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
    fetchSoftwareReleaseArtifact: async ({ artifact: { downloadPath } }) => {
      const body = bodies.get(downloadPath)
      assert.ok(body)
      return new Response(body)
    },
  }
  return { source, catalog, requestedChannels }
}

void describe('DesktopUpdateService', () => {
  for (const updatePolicy of ['optional', 'required'] as const) {
    void test(`Windows checks and downloads an attested unsigned ZIP (${updatePolicy})`, async () => {
      const { source } = createReleaseSource({ platform: 'win32', updatePolicy })
      const updater = new FakeUpdater('win32')
      const service = new DesktopUpdateService({
        releases: source,
        isWifi: async () => updatePolicy === 'required',
        updater,
        channel: 'stable',
        currentVersion: '0.1.7',
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
      })
      try {
        await service.checkForUpdates()
        if (updatePolicy === 'optional') await service.downloadUpdate()
        else
          await new Promise<void>((resolve) => {
            if (service.getState().phase === 'downloaded') resolve()
            else
              service.subscribe((state) => {
                if (state.phase === 'downloaded') resolve()
              })
          })
        assert.equal(service.getState().phase, 'downloaded')
        assert.equal(updater.downloadCalls, 1)
      } finally {
        await service.dispose()
      }
    })
  }
  void test('rejects unattested Windows archives before contacting the updater', async () => {
    const { source } = createReleaseSource({ platform: 'win32', unattested: true })
    const updater = new FakeUpdater('win32')
    const service = new DesktopUpdateService({
      releases: source,
      updater,
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
    })
    try {
      await assert.rejects(service.checkForUpdates(), /完整性/u)
      assert.equal(service.getState().phase, 'error')
      assert.equal(updater.feedUrl, '')
    } finally {
      await service.dispose()
    }
  })

  void test('shares admitted checks and downloads when state listeners reenter', async () => {
    const { source, requestedChannels } = createReleaseSource()
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService({
      releases: source,
      updater,
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })
    let nestedCheck: Promise<DesktopUpdateState> | undefined
    let nestedDownload: Promise<DesktopUpdateState> | undefined
    service.subscribe((state) => {
      if (state.phase === 'checking') nestedCheck = service.checkForUpdates()
      if (state.phase === 'downloading') nestedDownload = service.downloadUpdate()
    })
    try {
      const check = service.checkForUpdates()
      assert.equal(service.checkForUpdates(), check)
      await check
      assert.equal(nestedCheck, check)
      assert.equal(requestedChannels.length, 1)
      const download = service.downloadUpdate()
      assert.equal(service.downloadUpdate(), download)
      await download
      assert.equal(nestedDownload, download)
      assert.equal(updater.downloadCalls, 1)
    } finally {
      await service.dispose()
    }
  })

  void test('isolates a failing state observer and continues notifying other observers', async () => {
    const { source } = createReleaseSource()
    const service = new DesktopUpdateService({
      releases: source,
      updater: new FakeUpdater(),
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })
    const phases: string[] = []
    service.subscribe(() => {
      throw new Error('observer failed')
    })
    service.subscribe((state) => phases.push(state.phase))
    try {
      assert.equal((await service.checkForUpdates()).phase, 'available')
      assert.deepEqual(phases, ['checking', 'available'])
    } finally {
      await service.dispose()
    }
  })

  void test('disposal before a queued check prevents the remote request', async () => {
    const { source, requestedChannels } = createReleaseSource()
    const service = new DesktopUpdateService({
      releases: source,
      updater: new FakeUpdater(),
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })
    const checking = service.checkForUpdates()
    await service.dispose()
    await checking
    assert.deepEqual(requestedChannels, [])
  })
  void test('checks, downloads in the background, and enables immediate restart', async () => {
    const { source } = createReleaseSource()
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService({
      releases: source,
      isWifi: async () => false,
      updater,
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
    assert.doesNotThrow(() => service.start())
    assert.equal(service.getState().phase, 'downloaded')
    const install = updater.quitAndInstall.bind(updater)
    updater.quitAndInstall = () => {
      throw new Error('handoff failed')
    }
    assert.throws(() => service.restartToUpdate(), /handoff failed/u)
    assert.equal(service.getState().phase, 'downloaded')
    updater.quitAndInstall = install
    await service.restartToUpdate()
    assert.equal(service.getState().phase, 'restarting')
    updater.emit('update-downloaded', { version: '0.1.9' })
    await service.restartToUpdate()
    assert.equal(updater.restartCalls, 1)
    assert.deepEqual(updater.restartArguments, [true, true])
    assert.throws(() => service.checkForUpdates(), { code: 'CONFLICT' })
    updater.emit('error', new Error('native installer failed'))
    assert.equal(service.getState().phase, 'error')
    assert.equal(service.getState().targetVersion, '0.1.9')
    assert.equal((await service.downloadUpdate()).phase, 'downloaded')
    await service.dispose()
  })

  void test('enables Mac restart only after native preparation, including a retried update', async () => {
    const { source } = createReleaseSource()
    const updater = new FakeUpdater()
    const native = new EventEmitter()
    const service = new DesktopUpdateService({
      releases: source,
      updater,
      onMacInstallReady: (listener) => {
        native.on('ready', listener)
        return () => native.off('ready', listener)
      },
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })
    try {
      await service.checkForUpdates()
      assert.equal((await service.downloadUpdate()).phase, 'preparing')
      assert.throws(() => service.restartToUpdate(), { code: 'CONFLICT' })
      assert.throws(() => service.checkForUpdates(), { code: 'CONFLICT' })
      assert.equal(updater.restartCalls, 0)
      updater.emit('error', new Error('native preparation failed'))
      native.emit('ready')
      assert.equal(service.getState().phase, 'error')
      assert.equal((await service.downloadUpdate()).phase, 'preparing')
      native.emit('ready')
      assert.equal(service.getState().phase, 'downloaded')
      await service.restartToUpdate()
      native.emit('ready')
      assert.equal(service.getState().phase, 'restarting')
      assert.equal(updater.restartCalls, 1)
    } finally {
      await service.dispose()
    }
    assert.equal(native.listenerCount('ready'), 0)
  })

  void test('checks a pushed release without starting a second subscription', async () => {
    const { source, catalog, requestedChannels } = createReleaseSource()
    let opened = 0
    let published = false
    let stream!: ReadableStreamDefaultController<Uint8Array>
    const encode = new TextEncoder()
    const reconciled = deferred<void>()
    const available = deferred<void>()
    const service = new DesktopUpdateService({
      releases: {
        ...source,
        openSoftwareReleaseEvents: async (channel, signal, profile) => {
          assert.equal(channel, 'stable')
          assert.equal(profile, 'pro')
          opened++
          return new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller
                signal.addEventListener('abort', () => controller.close(), { once: true })
                controller.enqueue(encode.encode('event: release\ndata: {}\n\n'))
              },
            }),
            { headers: { 'Content-Type': 'text/event-stream' } }
          )
        },
        getCurrentSoftwareReleases: async (request) => {
          assert.equal(request.profile, 'pro')
          await source.getCurrentSoftwareReleases(request)
          return published
            ? catalog
            : { ...catalog, catalog: { ...catalog.catalog, artifacts: [] } }
        },
      },
      updater: new FakeUpdater(),
      profile: 'pro',
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      isWifi: async () => false,
    })
    service.subscribe((state) => {
      if (state.phase === 'idle') reconciled.resolve()
      if (state.phase === 'available') available.resolve()
    })
    try {
      service.start()
      service.start()
      await reconciled.promise
      assert.equal(opened, 1)
      published = true
      stream.enqueue(encode.encode('event: release\ndata: {}\n\n'))
      await available.promise
      assert.deepEqual(requestedChannels, ['stable', 'stable'])
      assert.equal((await service.downloadUpdate()).phase, 'downloaded')
    } finally {
      await service.dispose()
    }
  })

  void test('automatically downloads an optional update when Wi-Fi is available', async () => {
    const { source } = createReleaseSource()
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService({
      releases: source,
      isWifi: async () => true,
      updater,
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
    assert.equal(checked.updatePolicy, 'optional')
    await downloaded
    assert.equal(updater.downloadCalls, 1)
    assert.equal(service.getState().phase, 'downloaded')
    await service.dispose()
  })

  void test('rejects an unsigned stable metadata artifact before updater access', async () => {
    const { source } = createReleaseSource({ unsignedMetadata: true })
    const updater = new FakeUpdater()
    const service = new DesktopUpdateService({
      releases: source,
      updater,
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
    const service = new DesktopUpdateService({
      releases: source,
      updater,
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

  void test('switches the update channel at runtime and persists through preferences', async () => {
    const stable = createReleaseSource()
    const canary = createReleaseSource({ channel: 'canary' })
    const requestedChannels: string[] = []
    const source: SoftwareReleaseSource = {
      getCurrentSoftwareReleases: async (request) => {
        requestedChannels.push(request.channel)
        return request.channel === 'canary' ? canary.catalog : stable.catalog
      },
      fetchSoftwareReleaseArtifact: async (input, init) =>
        (requestedChannels.at(-1) === 'canary'
          ? canary.source
          : stable.source
        ).fetchSoftwareReleaseArtifact(input, init),
    }
    const updater = new FakeUpdater()
    let persisted: 'stable' | 'canary' = 'stable'
    const preferences = {
      get channel() {
        return persisted
      },
      automaticDownloads: true,
      setChannel: (channel: 'stable' | 'canary') => {
        persisted = channel
      },
    }
    const service = new DesktopUpdateService({
      releases: source,
      updater,
      preferences,
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
    })
    try {
      assert.equal(service.getState().channel, 'stable')
      assert.equal(service.getState().phase, 'idle')
      await service.setChannel('canary')
      assert.equal(persisted, 'canary')
      assert.equal(service.getState().channel, 'canary')
      assert.equal(service.getState().phase, 'available')
      assert.equal(updater.allowPrerelease, true)
      assert.ok(requestedChannels.includes('canary'))
    } finally {
      await service.dispose()
    }
  })
})

void describe('ReleaseFeedServer transfer ownership', () => {
  void test('only exposes admitted artifact routes and HEAD does not download', async () => {
    const { source, catalog } = createReleaseSource()
    let downloads = 0
    const feed = new ReleaseFeedServer(
      {
        ...source,
        fetchSoftwareReleaseArtifact: async (...args) => {
          downloads++
          return source.fetchSoftwareReleaseArtifact(...args)
        },
      },
      catalog
    )
    const starting = feed.listen()
    assert.equal(feed.listen(), starting)
    const url = await starting
    try {
      const metadata = catalog.catalog.artifacts[0]!
      const head = await fetch(`${url}latest-mac.yml`, { method: 'HEAD' })
      assert.equal(head.status, 200)
      assert.equal(head.headers.get('content-length'), String(metadata.sizeBytes))
      assert.equal(await head.text(), '')
      assert.equal((await fetch(new URL('/wrong/latest-mac.yml', url))).status, 404)
      assert.equal((await fetch(`${url}missing.zip`)).status, 404)
      assert.equal((await fetch(`${url}latest-mac.yml`, { method: 'POST' })).status, 405)
      assert.equal(
        (await fetch(`${url}latest-mac.yml`, { headers: { Range: 'bytes=0-1' } })).status,
        416
      )
      assert.equal(downloads, 0)
    } finally {
      await feed.close()
    }
  })

  void test('client disconnect cancels the upstream request while waiting for headers', {
    timeout: 5_000,
  }, async () => {
    const { source, catalog } = createReleaseSource()
    const entered = deferred<void>()
    const cancelled = deferred<void>()
    const feed = new ReleaseFeedServer(
      {
        ...source,
        fetchSoftwareReleaseArtifact: (_input, init) =>
          new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener(
              'abort',
              () => {
                cancelled.resolve()
                reject(init!.signal!.reason)
              },
              { once: true }
            )
            entered.resolve()
          }),
      },
      catalog
    )
    const url = await feed.listen()
    const client = new AbortController()
    const response = fetch(`${url}latest-mac.yml`, { signal: client.signal }).then(
      () => false,
      () => true
    )
    try {
      await entered.promise
      client.abort()
      assert.equal(await response, true)
      await cancelled.promise
    } finally {
      client.abort()
      await feed.close()
    }
  })

  void test('close waits for an admitted response and cancels its late body', {
    timeout: 5_000,
  }, async () => {
    const { source, catalog } = createReleaseSource()
    const entered = deferred<void>()
    const pending = deferred<Response>()
    let signal: AbortSignal | null | undefined
    let bodyCancelled = false
    const feed = new ReleaseFeedServer(
      {
        ...source,
        fetchSoftwareReleaseArtifact: (_input, init) => {
          signal = init?.signal
          entered.resolve()
          return pending.promise
        },
      },
      catalog
    )
    const url = await feed.listen()
    const client = fetch(`${url}latest-mac.yml`).then(
      () => false,
      () => true
    )
    await entered.promise
    let closed = false
    const closing = feed.close()
    assert.equal(feed.close(), closing)
    void closing.then(() => {
      closed = true
    })
    await Promise.resolve()
    assert.equal(signal?.aborted, true)
    assert.equal(closed, false)
    pending.resolve(
      new Response(
        new ReadableStream({
          cancel() {
            bodyCancelled = true
          },
        })
      )
    )
    await closing
    assert.equal(bodyCancelled, true)
    assert.equal(await client, true)
    await assert.rejects(feed.listen(), { code: 'INVARIANT' })
  })

  void test('native Node closes a streaming response and drains its upstream body', {
    timeout: 15_000,
  }, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-update-native-'))
    const bundle = join(directory, 'feed.mjs')
    const root = resolve(import.meta.dirname, '../../../..')
    try {
      await promisify(execFile)(
        'bun',
        [
          'build',
          join(import.meta.dirname, 'fixtures/releaseFeedNative.mjs'),
          '--target=node',
          '--tsconfig-override',
          join(root, 'tsconfig/node.json'),
          '--outfile',
          bundle,
        ],
        { cwd: root, timeout: 10_000 }
      )
      const { stdout } = await promisify(execFile)('node', [bundle], { timeout: 5_000 })
      assert.match(stdout, /native update transfer cancellation verified/u)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  void test('stops an oversized metadata stream at the signed size', {
    timeout: 5_000,
  }, async () => {
    const { source, catalog } = createReleaseSource()
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(catalog.catalog.artifacts[0]!.sizeBytes + 1))
      },
      cancel() {
        cancelled = true
      },
    })
    const feed = new ReleaseFeedServer(
      { ...source, fetchSoftwareReleaseArtifact: async () => new Response(body) },
      catalog
    )
    const url = await feed.listen()
    try {
      const response = await fetch(`${url}latest-mac.yml`)
      assert.equal(response.status, 502)
      assert.equal(await response.text(), '')
      assert.equal(cancelled, true)
    } finally {
      await feed.close()
    }
  })

  void test('closing while the socket binds releases it and rejects startup', async () => {
    const { source, catalog } = createReleaseSource()
    const feed = new ReleaseFeedServer(source, catalog)
    const startup = feed.listen()
    const rejected = assert.rejects(startup, { code: 'INVARIANT' })
    await feed.close()
    await rejected
  })
})

void test('a catalog received after disposal cannot start or publish a new update feed', async () => {
  const { source, catalog } = createReleaseSource()
  let release!: (value: ResolvedSoftwareReleaseCatalog) => void
  const pendingCatalog = new Promise<ResolvedSoftwareReleaseCatalog>((resolve) => {
    release = resolve
  })
  const updater = new FakeUpdater()
  const service = new DesktopUpdateService({
    releases: {
      ...source,
      getCurrentSoftwareReleases: () => pendingCatalog,
    },
    updater,
    channel: 'stable',
    currentVersion: '0.1.7',
    isPackaged: true,
    platform: 'darwin',
    arch: 'arm64',
  })
  const checking = service.checkForUpdates()
  try {
    await service.dispose()
    const disposedState = service.getState()
    release(catalog)
    await checking
    assert.equal(updater.feedUrl, '')
    assert.deepEqual(service.getState(), disposedState)
  } finally {
    release(catalog)
    await checking.catch(() => undefined)
    await service.dispose()
  }
})

void test('disposal waits for an already listening feed and closes it before sharing completion', async () => {
  const { source } = createReleaseSource()
  let release!: () => void
  const allowed = new Promise<void>((resolve) => {
    release = resolve
  })
  let listening!: (url: string) => void
  const ready = new Promise<string>((resolve) => {
    listening = resolve
  })
  const originalListen = ReleaseFeedServer.prototype.listen
  ReleaseFeedServer.prototype.listen = async function () {
    const url = await originalListen.call(this)
    listening(url)
    await allowed
    return url
  }
  const updater = new FakeUpdater()
  const service = new DesktopUpdateService({
    releases: source,
    updater,
    channel: 'stable',
    currentVersion: '0.1.7',
    isPackaged: true,
    platform: 'darwin',
    arch: 'arm64',
  })
  const checking = service.checkForUpdates()
  try {
    const url = await ready
    let disposed = false
    const closing = service.dispose()
    assert.equal(service.dispose(), closing)
    void closing.then(() => {
      disposed = true
    })
    await Promise.resolve()
    assert.equal(disposed, false)
    release()
    await closing
    await checking
    assert.equal(updater.feedUrl, '')
    await assert.rejects(fetch(`${url}latest-mac.yml`, { signal: AbortSignal.timeout(1_000) }))
    assert.throws(() => service.checkForUpdates(), { code: 'UNAVAILABLE' })
    assert.throws(() => service.downloadUpdate(), { code: 'UNAVAILABLE' })
    assert.throws(() => service.restartToUpdate(), { code: 'UNAVAILABLE' })
  } finally {
    release()
    await checking.catch(() => undefined)
    await service.dispose()
    ReleaseFeedServer.prototype.listen = originalListen
  }
})

void test('late updater errors are consumed without state changes while its admitted check settles', async () => {
  const { source } = createReleaseSource()
  const updater = new FakeUpdater()
  let entered!: () => void
  const checkingStarted = new Promise<void>((resolve) => {
    entered = resolve
  })
  let fail!: (error: Error) => void
  updater.checkForUpdates = () => {
    entered()
    return new Promise<UpdateCheckResult>((_resolve, reject) => {
      fail = reject
    })
  }
  const service = new DesktopUpdateService({
    releases: source,
    updater,
    channel: 'stable',
    currentVersion: '0.1.7',
    isPackaged: true,
    platform: 'darwin',
    arch: 'arm64',
  })
  const checking = service.checkForUpdates()
  await checkingStarted
  await service.dispose()
  const disposedState = service.getState()
  const error = new Error('check completed after shutdown')
  try {
    assert.doesNotThrow(() => updater.emit('error', error))
  } finally {
    fail(error)
    await checking
  }
  assert.deepEqual(service.getState(), disposedState)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(updater.listenerCount('error'), 0)
})

void test('pause drains cancellation before allowing resume and ignores cancellation errors', async () => {
  const { source } = createReleaseSource()
  const updater = new FakeUpdater()
  const service = new DesktopUpdateService({
    releases: source,
    updater,
    channel: 'stable',
    currentVersion: '0.1.7',
    isPackaged: true,
    platform: 'darwin',
    arch: 'arm64',
  })
  const entered = deferred<void>()
  const drained = deferred<void>()
  updater.downloadUpdate = async function (token?: CancellationToken) {
    entered.resolve()
    await new Promise<void>((resolve) => token!.once('cancel', resolve))
    await drained.promise
    this.emit('error', new Error('cancelled'))
    throw new Error('cancelled')
  }
  try {
    await service.checkForUpdates()
    const download = service.downloadUpdate()
    await entered.promise
    const pause = service.pauseUpdate()
    assert.equal(service.downloadUpdate(), download)
    drained.resolve()
    assert.equal((await pause).phase, 'paused')
    assert.equal((await download).phase, 'paused')
    updater.downloadUpdate = FakeUpdater.prototype.downloadUpdate
    assert.equal((await service.downloadUpdate()).phase, 'downloaded')
  } finally {
    await service.dispose()
  }
})

void test('feed forwards and validates byte ranges without changing the upstream status', async () => {
  const { source, catalog } = createReleaseSource()
  const packageArtifact = catalog.catalog.artifacts[1]!
  const feed = new ReleaseFeedServer(
    {
      ...source,
      fetchSoftwareReleaseArtifact: async (_input, init) => {
        assert.equal(new Headers(init?.headers).get('range'), 'bytes=2-6')
        return new Response('ckage', { status: 206, headers: { 'Content-Range': 'bytes 2-6/7' } })
      },
    },
    catalog
  )
  try {
    const url = await feed.listen()
    const response = await fetch(`${url}${packageArtifact.fileName}`, {
      headers: { Range: 'bytes=2-6' },
    })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), 'bytes 2-6/7')
    assert.equal(response.headers.get('content-length'), '5')
    assert.equal(await response.text(), 'ckage')
  } finally {
    await feed.close()
  }
})

void test('service resumes real HTTP cache after pause and restart, then feeds only verified local bytes', async () => {
  const { source, catalog } = createReleaseSource({ platform: 'win32' })
  const directory = await mkdtemp(join(tmpdir(), 'update-service-resume-'))
  const body = Buffer.alloc(131072, 42)
  const packageArtifact = {
    ...catalog.catalog.artifacts[1]!,
    sizeBytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
  }
  const releases = {
    ...catalog,
    catalog: { ...catalog.catalog, artifacts: [catalog.catalog.artifacts[0]!, packageArtifact] },
  }
  const ranges: Array<string | undefined> = []
  const server = createServer((request, response) => {
    ranges.push(request.headers.range)
    if (!request.headers.range) {
      response.writeHead(200, { 'Content-Length': body.length })
      response.write(body.subarray(0, 32768))
    } else {
      response.writeHead(206, { 'Content-Range': `bytes 32768-${body.length - 1}/${body.length}` })
      response.end(body.subarray(32768))
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const makeService = () =>
    new DesktopUpdateService({
      releases: {
        getCurrentSoftwareReleases: async () => releases,
        fetchSoftwareReleaseArtifact: (input, init) =>
          input.artifact.downloadPath === packageArtifact.downloadPath
            ? fetch(`http://127.0.0.1:${address.port}/package`, init)
            : source.fetchSoftwareReleaseArtifact(input, init),
      },
      updater: new FakeUpdater('win32'),
      downloadCache: new UpdateDownloadCache(directory),
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
    })
  const first = makeService()
  let second: DesktopUpdateService | undefined
  try {
    await first.checkForUpdates()
    let paused: Promise<DesktopUpdateState> | undefined
    first.subscribe((state) => {
      if (state.transferredBytes === 32768 && !paused) paused = first.pauseUpdate()
    })
    assert.equal((await first.downloadUpdate()).phase, 'paused')
    await paused
    await first.dispose()
    second = makeService()
    await second.checkForUpdates()
    const percentages: number[] = []
    second.subscribe((state) => {
      if (state.percent !== undefined) percentages.push(state.percent)
    })
    assert.equal((await second.downloadUpdate()).phase, 'downloaded')
    assert.deepEqual(ranges, [undefined, 'bytes=32768-'])
    assert.ok(percentages.every((value, index) => index === 0 || value >= percentages[index - 1]!))
  } finally {
    await first.dispose()
    await second?.dispose()
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await rm(directory, { recursive: true, force: true })
  }
})

for (const mode of ['recovers', 'exhausted', 'pause-retry', 'bad-hash'] as const) {
  void test(`automatic update retry ${mode} preserves HTTP ranges and reports preparation`, {
    timeout: 15_000,
  }, async () => {
    const { source, catalog } = createReleaseSource({ platform: 'win32' })
    const directory = await mkdtemp(join(tmpdir(), 'update-service-retry-'))
    const body = Buffer.alloc(131072, 42)
    const packageArtifact = {
      ...catalog.catalog.artifacts[1]!,
      sizeBytes: body.length,
      sha256: createHash('sha256').update(body).digest('hex'),
    }
    const ranges: Array<string | undefined> = []
    const server = createServer((request, response) => {
      ranges.push(request.headers.range)
      const start = Number(request.headers.range?.match(/bytes=(\d+)-/u)?.[1] ?? 0)
      const responseHeaders: Record<string, string | number> = {
        'Content-Length': body.length - start,
      }
      if (start)
        responseHeaders['Content-Range'] = `bytes ${start}-${body.length - 1}/${body.length}`
      response.writeHead(start ? 206 : 200, responseHeaders)
      if (mode === 'bad-hash') response.end(Buffer.alloc(body.length, 0))
      else if (ranges.length <= 3 || mode === 'exhausted' || mode === 'pause-retry') {
        response.write(body.subarray(start, start + 8192))
        setTimeout(() => response.destroy(), 20)
      } else response.end(body.subarray(start))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const updater = new FakeUpdater('win32')
    const service = new DesktopUpdateService({
      releases: {
        getCurrentSoftwareReleases: async () => ({
          ...catalog,
          catalog: {
            ...catalog.catalog,
            artifacts: [catalog.catalog.artifacts[0]!, packageArtifact],
          },
        }),
        fetchSoftwareReleaseArtifact: (input, init) =>
          input.artifact.downloadPath === packageArtifact.downloadPath
            ? fetch(`http://127.0.0.1:${address.port}/package`, init)
            : source.fetchSoftwareReleaseArtifact(input, init),
      },
      updater,
      downloadCache: new UpdateDownloadCache(directory),
      channel: 'stable',
      currentVersion: '0.1.7',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
    })
    const states: DesktopUpdateState[] = []
    let paused: Promise<DesktopUpdateState> | undefined
    service.subscribe((state) => {
      states.push(state)
      if (state.phase === 'retrying' && mode === 'pause-retry') paused = service.pauseUpdate()
    })
    try {
      await service.checkForUpdates()
      const operation = service.downloadUpdate()
      if (mode === 'exhausted' || mode === 'bad-hash') {
        await assert.rejects(operation)
        assert.equal(service.getState().phase, 'error')
        assert.equal(updater.downloadCalls, 0)
      } else if (mode === 'pause-retry') {
        assert.equal((await operation).phase, 'paused')
        await paused
        assert.equal(ranges.length, 1)
        assert.ok(!states.some((state) => state.phase === 'error'))
      } else {
        assert.equal((await operation).phase, 'downloaded')
        assert.equal(updater.downloadCalls, 1)
        assert.ok(!states.some((state) => state.phase === 'error'))
        const phases = states.map((state) => state.phase)
        assert.ok(phases.indexOf('verifying') < phases.indexOf('preparing'))
        assert.ok(phases.indexOf('preparing') < phases.indexOf('downloaded'))
      }
      const retries = states
        .filter((state) => state.phase === 'retrying')
        .map((state) => state.retryAttempt)
      assert.deepEqual(retries, mode === 'bad-hash' ? [] : mode === 'pause-retry' ? [1] : [1, 2, 3])
      if (mode === 'recovers' || mode === 'exhausted')
        assert.deepEqual(ranges, [undefined, 'bytes=8192-', 'bytes=16384-', 'bytes=24576-'])
      assert.equal(
        states.filter((state) => state.phase === 'error').length,
        mode === 'bad-hash' || mode === 'exhausted' ? 1 : 0
      )
    } finally {
      await service.dispose()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(directory, { recursive: true, force: true })
    }
  })
}

for (const mode of ['active', 'paused', 'completed', 'superseded', 'rollback'] as const) {
  void test(`release notification during ${mode} download respects the verification boundary`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'update-replacement-'))
    const directory = join(root, 'downloads')
    const base = createReleaseSource().catalog
    const old = '1.2.9'
    const latest = '1.2.12'
    const firstNotification =
      mode === 'superseded' ? '1.2.10' : mode === 'rollback' ? '1.2.8' : latest
    let published = old
    let checked = old
    let stream!: ReadableStreamDefaultController<Uint8Array>
    const lookup = Promise.withResolvers<void>()
    const releaseLookup = Promise.withResolvers<void>()
    const partial = Promise.withResolvers<void>()
    const finished = Promise.withResolvers<void>()
    const paused = Promise.withResolvers<void>()
    let body!: ReadableStreamDefaultController<Uint8Array>
    const files: string[] = []
    const installs: string[] = []
    const bytes = Buffer.from('package')
    const source: SoftwareReleaseSource = {
      openSoftwareReleaseEvents: async (_channel, signal) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              stream = controller
              signal.addEventListener('abort', () => controller.close(), { once: true })
            },
          }),
          { headers: { 'Content-Type': 'text/event-stream' } }
        ),
      getCurrentSoftwareReleases: async () => {
        const version = published
        if (version === firstNotification) {
          lookup.resolve()
          await releaseLookup.promise
        }
        return {
          ...base,
          catalog: {
            ...base.catalog,
            artifacts: base.catalog.artifacts.map((artifact) => ({
              ...artifact,
              version,
              ...(artifact.format === 'zip'
                ? {
                    fileName: `${version}.zip`,
                    downloadPath: `/v1/releases/download/${version}`,
                    sizeBytes: bytes.length,
                    sha256: createHash('sha256').update(bytes).digest('hex'),
                  }
                : {}),
            })),
          },
        }
      },
      fetchSoftwareReleaseArtifact: async (input, init) => {
        const version = input.artifact.downloadPath.split('/').at(-1)!
        files.push(version)
        assert.equal(new Headers(init?.headers).get('range'), null)
        if (version !== old) return new Response(bytes)
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              body = controller
              controller.enqueue(bytes.subarray(0, 1))
              init!.signal!.addEventListener(
                'abort',
                () => controller.error(new Error('aborted')),
                { once: true }
              )
            },
          })
        )
      },
    }
    const updater = Object.assign(new FakeUpdater(), {
      checkForUpdates: async () => {
        checked = published
        updater.emit('update-available', { version: checked, files: [{ url: `${checked}.zip` }] })
        return { isUpdateAvailable: true }
      },
      downloadUpdate: async () => {
        installs.push(checked)
        updater.emit('update-downloaded', { version: checked })
        return []
      },
    })
    const service = new DesktopUpdateService({
      updater,
      releases: source,
      channel: 'stable',
      downloadCache: new UpdateDownloadCache(directory),
      currentVersion: '1.0.0',
      platform: 'darwin',
      arch: 'arm64',
      isPackaged: true,
    })
    service.subscribe((state) => {
      if (state.transferredBytes === 1) partial.resolve()
      if (state.phase === 'paused' && state.targetVersion === latest) paused.resolve()
      if (state.phase === 'downloaded') finished.resolve()
    })
    try {
      service.start()
      await service.checkForUpdates()
      const first = service.downloadUpdate()
      await partial.promise
      if (mode === 'paused') {
        await service.pauseUpdate()
        await first
      }
      published = firstNotification
      stream.enqueue(new TextEncoder().encode('event: release\ndata: {}\n\n'))
      await lookup.promise
      if (mode === 'completed') {
        body.enqueue(bytes.subarray(1))
        body.close()
        await finished.promise
      }
      if (mode === 'superseded') {
        published = latest
        stream.enqueue(new TextEncoder().encode('event: release\ndata: {}\n\n'))
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
      releaseLookup.resolve()
      if (mode === 'rollback') {
        await new Promise<void>((resolve) => setImmediate(resolve))
        assert.equal(service.getState().phase, 'downloading')
        body.enqueue(bytes.subarray(1))
        body.close()
      }
      await first
      if (mode === 'paused') {
        await paused.promise
        assert.deepEqual(files, [old])
        assert.deepEqual(await readdir(directory), [])
        await service.downloadUpdate()
      }
      await finished.promise
      await new Promise<void>((resolve) => setImmediate(resolve))
      assert.deepEqual(files, mode === 'completed' || mode === 'rollback' ? [old] : [old, latest])
      assert.deepEqual(installs, [mode === 'completed' || mode === 'rollback' ? old : latest])
    } finally {
      releaseLookup.resolve()
      await service.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
}

void test('late and mismatched download events cannot authorize restart', async () => {
  const { source } = createReleaseSource()
  const updater = new FakeUpdater()
  const service = new DesktopUpdateService({
    releases: source,
    updater,
    channel: 'stable',
    currentVersion: '0.1.7',
    isPackaged: true,
    platform: 'darwin',
    arch: 'arm64',
  })
  try {
    updater.emit('update-downloaded', { version: '0.1.9' })
    assert.equal(service.getState().phase, 'idle')
    await service.checkForUpdates()
    updater.emit('update-downloaded', { version: '0.1.9' })
    assert.equal(service.getState().phase, 'available')
    updater.downloadUpdate = async () => {
      updater.emit('update-downloaded', { version: '0.1.8' })
      assert.equal(service.getState().phase, 'downloading')
      assert.throws(() => service.restartToUpdate(), { code: 'CONFLICT' })
      return FakeUpdater.prototype.downloadUpdate.call(updater)
    }
    assert.equal((await service.downloadUpdate()).phase, 'downloaded')
    assert.equal(updater.restartCalls, 0)
  } finally {
    await service.dispose()
  }
})
