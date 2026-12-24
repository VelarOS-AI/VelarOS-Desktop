// 用途：通过 electron-builder 的 Windows 重命名步骤核对两种发行介质和更新清单的程序身份。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import yaml from 'js-yaml'
import { coreBuilderConfig } from '../../../scripts/build/desktopProfile.mjs'
import prepareWindowsUpdater from '../../../scripts/build/prepareWindowsUpdater.mjs'

const require = createRequire(import.meta.url)
const { AppInfo } = require('app-builder-lib/out/appInfo.js')
const { Platform } = require('app-builder-lib')
const { AppUpdater } = require('electron-updater/out/AppUpdater.js')
const {
  createElectronFrameworkSupport,
} = require('app-builder-lib/out/electron/ElectronFramework.js')
const projectDir = resolve(import.meta.dirname, '../../..')
const base = yaml.load(await readFile(join(projectDir, 'electron-builder.yml'), 'utf8'))
const metadata = JSON.parse(await readFile(join(projectDir, 'package.json'), 'utf8'))
const sourceSha256 = 'a'.repeat(64)

for (const profile of ['lite', 'pro']) {
  for (const core of [false, true]) {
    test(`Windows ${profile} ${core ? 'core' : 'full'} records the executable actually renamed by electron-builder`, async (t) => {
      const appOutDir = await mkdtemp(join(tmpdir(), 'velaros-win-name-'))
      t.after(() => rm(appOutDir, { recursive: true, force: true }))
      const config = core ? coreBuilderConfig(base, 'win32') : structuredClone(base)
      const appInfo = new AppInfo({ config, metadata }, undefined, config.win)
      const packager = {
        appInfo,
        config,
        info: {
          appInfo,
          config,
          repositoryInfo: { type: 'github', user: 'VelarOS-AI', project: 'VelarOS-Desktop' },
        },
        platform: Platform.WINDOWS,
        platformSpecificBuildOptions: config.win,
        projectDir,
        expandMacro: (value) => value,
        getResourcesDir: (directory) => join(directory, 'resources'),
      }
      const resources = packager.getResourcesDir(appOutDir)
      await mkdir(resources)
      await mkdir(join(appOutDir, 'locales'))
      await writeFile(join(appOutDir, 'locales', 'fr.pak'), 'fixture')
      await writeFile(join(appOutDir, 'electron.exe'), 'runtime fixture')
      await writeFile(
        join(resources, 'runtime-seed.json'),
        JSON.stringify({ node: { sourceSha256 } })
      )
      const framework = await createElectronFrameworkSupport(config, packager)
      await framework.beforeCopyExtraFiles({ appOutDir, packager, platformName: 'win32' })
      const context = { appOutDir, packager, electronPlatformName: 'win32' }
      await prepareWindowsUpdater(context, { core, embedded: true })
      const manifest = JSON.parse(
        await readFile(join(appOutDir, 'windows-update-manifest.json'), 'utf8')
      )
      assert.equal(manifest.executable, 'VelarOS.exe')
      assert.equal(manifest.appId, 'com.velaros.desktop')
      assert.match(
        await readFile(join(resources, 'windows-maintenance.ps1'), 'utf8'),
        /com\.velaros\.desktop:data:1/u
      )
      assert.equal(typeof require(join(resources, 'windows-update.cjs')).prepare, 'function')
      assert.ok(manifest.entries.includes(manifest.executable))
      assert.equal(await readFile(join(appOutDir, manifest.executable), 'utf8'), 'runtime fixture')
      assert.equal(manifest.reuseNodeSha256, undefined)
      if (core) {
        const appUpdateConfigPath = join(resources, 'app-update.yml')
        const baseCachePath = join(appOutDir, 'fixture-cache')
        const updater = new AppUpdater(null, {
          version: metadata.version,
          baseCachePath,
          appUpdateConfigPath,
        })
        updater.logger = null
        assert.equal((await updater.configOnDisk.value).repo, 'VelarOS-Desktop')
        const download = await updater.getOrCreateDownloadHelper()
        assert.equal(
          download.cacheDirForPendingUpdate,
          join(baseCachePath, 'velaros-desktop-updater', 'pending')
        )
      }

      await rename(join(appOutDir, manifest.executable), join(appOutDir, 'PreviousProduct.exe'))
      await assert.rejects(prepareWindowsUpdater(context, { core }), /VelarOS\.exe/u)
    })
  }
}
