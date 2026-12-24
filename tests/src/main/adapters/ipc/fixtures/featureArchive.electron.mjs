// 用途：在临时用户目录运行生产注册表、Feature 服务和 IPC，只接管原生选择器的用户回执。
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { IpcChannel } from '@velaros/ipc'
import { createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { Result } from '@velaros-ai/velaros/core/result'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { createFeatureIpc } from '@main/adapters/ipc/FeatureIpc'
import { pickDirectory } from '@main/adapters/windows/native'
import { tagVelarWindow } from '@main/adapters/windows/WindowIdentity'
import { FeatureService } from '@main/application/services/FeatureService'
import { FeatureActivationPreferences } from '@main/infrastructure/storage/FeatureActivationPreferences'
import { FeatureImport } from '@main/infrastructure/storage/FeatureImport'
import { PeopleStore } from '@main/infrastructure/storage/PeopleStore'
import { PluginStore } from '@main/infrastructure/storage/PluginStore'

const fixtures = process.argv[2]
const root = process.argv[3]
const catalog = process.argv[4] ?? resolve('resources/plugins')
app.setPath('userData', join(root, 'app-data'))
if (process.platform === 'darwin') app.setActivationPolicy('accessory')
async function start() {
  await app.whenReady()
  const directory = join(root, 'registry')
  await mkdir(directory, { recursive: true })
  const registry = createSkillRegistry({
    directory,
    nodeVersion: process.versions.node,
    installer: { install: async () => {} },
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(directory, 'lock.sqlite'))),
  })
  const features = new FeatureService(
    registry,
    new FeatureImport(join(root, 'staging')),
    new PluginStore(join(root, 'plugins'), catalog),
    {
      getPluginManifest: async () => ({
        baseUrl: 'https://example.invalid',
        value: { plugins: {} },
      }),
      fetchPluginArtifact: async () =>
        assert.fail('Reference import must never download an artifact'),
    },
    new PeopleStore(join(root, 'people')),
    undefined,
    new FeatureActivationPreferences(join(root, 'preferences.json'), 'lite')
  )
  const release = createFeatureIpc(features).register()
  ipcMain.handle(IpcChannel.System_PickDirectory, () => Result.wrap(pickDirectory))
  const window = new BrowserWindow({
    show: false,
    width: 1100,
    height: 850,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(fixtures, 'preload.cjs'),
    },
  })
  tagVelarWindow(window, 'main')
  let pending
  const proof = (globalThis.archiveDialogs = {
    directory: null,
    saves: [],
    folders: 0,
    finishSave(filePath) {
      assert.ok(pending)
      pending({ canceled: !filePath, filePath: filePath ?? '' })
      pending = undefined
    },
    tag: (kind) => tagVelarWindow(window, kind),
  })
  dialog.showSaveDialog = (owner, options) => {
    assert.equal(owner, window)
    assert.equal(pending, undefined)
    proof.saves.push(options)
    return new Promise((resolve) => {
      pending = resolve
    })
  }
  dialog.showOpenDialog = async (options) => {
    assert.ok(options.properties.includes('openDirectory'))
    assert.ok(!options.properties.includes('openFile'))
    proof.folders++
    return { canceled: !proof.directory, filePaths: proof.directory ? [proof.directory] : [] }
  }
  app.once('before-quit', release)
  await window.loadFile(join(fixtures, 'index.html'))
}
void start().catch((error) => {
  console.error(error)
  app.exit(1)
})
