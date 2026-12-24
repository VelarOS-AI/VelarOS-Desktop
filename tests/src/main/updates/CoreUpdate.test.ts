import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { UpdateInfo } from 'electron-updater'
import { load } from 'js-yaml'
import { DesktopUpdateService } from '../../../../src/main/application/services/DesktopUpdateService'
import type { DesktopUpdateProfile } from '../../../../src/main/domain/types/UpdatesTypes'
import { UpdateDownloadCache } from '../../../../src/main/infrastructure/storage/UpdateDownloadCache'
import { coreRelease, type ReleasePlatform, seedId, sha512 } from './fixtures/coreRelease'

// 走真实 ReleaseFeedServer 与持久下载缓存。替身只替换最后的平台安装端，按收到的原生元数据下载验 SHA-512。
function setup(
  platform: ReleasePlatform,
  seedChecks: boolean[],
  data: string,
  profile: DesktopUpdateProfile = 'pro',
  feedProfile = profile
) {
  const { arch, metadata, fullName, coreName, releases, bodies } = coreRelease(
    platform,
    feedProfile
  )
  const downloaded: string[] = []
  const handed: string[] = []
  const requested: string[] = []
  class Native extends EventEmitter {
    rejectCorePreparation = false
    url = ''
    info!: UpdateInfo
    autoInstallOnAppQuit = true
    autoDownload = false
    autoRunAppAfterInstall = true
    disableDifferentialDownload = false
    allowPrerelease = false
    logger = null
    setFeedURL(options: { url: string }) {
      this.url = options.url
    }
    async checkForUpdates() {
      const response = await fetch(`${this.url}${metadata}`)
      assert.equal(response.status, 200)
      this.info = load(await response.text()) as UpdateInfo
      this.emit('update-available', this.info)
      return {
        isUpdateAvailable: true,
        updateInfo: this.info,
        versionInfo: this.info,
        downloadPromise: null,
      }
    }
    async downloadUpdate() {
      const record = this.updateFile()
      const response = await fetch(`${this.url}${record.url}`)
      const bytes = Buffer.from(await response.arrayBuffer())
      assert.equal(sha512(bytes), record.sha512)
      downloaded.push(record.url)
      if (this.rejectCorePreparation && record.url === coreName)
        throw new Error('Node seed disappeared during native preparation')
      this.emit('update-downloaded', this.info)
      return [record.url]
    }
    quitAndInstall() {
      handed.push(this.updateFile().url)
    }
    private updateFile() {
      const extension = platform === 'linux' ? '.AppImage' : '.zip'
      const record = this.info.files.find((file) => file.url.endsWith(extension))
      assert.ok(record)
      return record
    }
  }
  const native = new Native()
  const service = new DesktopUpdateService({
    profile,
    platform,
    arch,
    channel: 'stable',
    currentVersion: '1.2.2',
    isPackaged: true,
    updater: native,
    downloadCache: new UpdateDownloadCache(data),
    canReuseSeed: async (id) => {
      assert.equal(id, seedId)
      return seedChecks.length > 1 ? seedChecks.shift()! : seedChecks[0]!
    },
    releases: {
      async getCurrentSoftwareReleases(request) {
        assert.equal(request.profile, profile)
        return releases
      },
      async fetchSoftwareReleaseArtifact({ artifact }) {
        requested.push(artifact.fileName)
        return new Response(bodies.get(artifact.fileName))
      },
    },
  })
  return { service, native, downloaded, handed, requested, coreName, fullName }
}
for (const platform of ['darwin', 'win32', 'linux'] as const) {
  for (const profile of ['lite', 'pro'] as const) {
    for (const [label, checks, expected] of [
      ['matched', [true], 'core'],
      ['missing', [false], 'full'],
      ['lost before download', [true, false], 'full'],
      ['lost after verified download', [true, true, false], 'full'],
      ['lost before restart', [true, true, true, false], 'retry'],
    ] as const) {
      void test(`${platform} ${profile} ${label}`, async (t) => {
        const root = await mkdtemp(join(tmpdir(), 'velaros-update-seed-'))
        const { service, native, downloaded, handed, coreName, fullName } = setup(
          platform,
          [...checks],
          root,
          profile
        )
        t.after(async () => {
          await service.dispose()
          await rm(root, { recursive: true, force: true })
        })
        assert.equal((await service.checkForUpdates()).phase, 'available')
        assert.equal((await service.downloadUpdate()).phase, 'downloaded')
        if (expected === 'core' || expected === 'retry')
          assert.equal(native.autoInstallOnAppQuit, false)
        await service.restartToUpdate()
        if (expected === 'retry') {
          assert.deepEqual(handed, [])
          assert.deepEqual(downloaded, [coreName, fullName])
          assert.equal(service.getState().phase, 'downloaded')
          await service.restartToUpdate()
        }
        assert.deepEqual(handed, [expected === 'core' ? coreName : fullName])
        assert.equal(service.getState().phase, 'restarting')
      })
    }
  }
}
void test('a Lite install does not adopt a Pro feed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-other-profile-'))
  const { service, requested } = setup('darwin', [false], root, 'lite', 'pro')
  t.after(async () => {
    await service.dispose()
    await rm(root, { recursive: true, force: true })
  })
  assert.equal((await service.checkForUpdates()).phase, 'idle')
  assert.deepEqual(requested, [])
})

void test('loss of the seed during Windows native preparation downloads the full ZIP in the same request', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-native-prepare-'))
  const { service, native, handed, downloaded, coreName, fullName } = setup(
    'win32',
    [true, true, true, false],
    root
  )
  t.after(async () => {
    await service.dispose()
    await rm(root, { recursive: true, force: true })
  })
  native.rejectCorePreparation = true
  assert.equal((await service.checkForUpdates()).phase, 'available')
  assert.equal((await service.downloadUpdate()).phase, 'downloaded')
  await service.restartToUpdate()
  assert.deepEqual(downloaded, [coreName, fullName])
  assert.deepEqual(handed, [fullName])
})
