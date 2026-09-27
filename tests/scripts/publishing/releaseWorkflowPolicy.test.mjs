// 用途：锁定 Desktop 本机原生发布、GitHub Actions 禁用和安装包配置边界。
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

test('the repository carries no GitHub Actions workflows', () => {
  // 发布、检查都在本机跑；一个工作流文件都没有，推送就不会触发任何 Actions。
  assert.equal(existsSync(resolve(repoRoot, '.github/workflows')), false)
})

test('the public release entry stages and finalizes macOS entirely on the local host', async () => {
  const packageJson = JSON.parse(await readFile(resolve(repoRoot, 'package.json'), 'utf8'))
  assert.equal(
    packageJson.scripts.release,
    'node scripts/package-scripts/run.mjs release:local-mac'
  )

  const localRelease = await readFile(
    resolve(repoRoot, 'scripts/publishing/releaseLocalMacCandidates.mjs'),
    'utf8'
  )
  assert.match(localRelease, /await stageMac\(/u)
  assert.match(localRelease, /--finalize-staged/u)
  assert.match(localRelease, /mac-local-release/u)
  assert.match(localRelease, /gh', \['auth', 'token'/u)
  assert.doesNotMatch(localRelease, /workflow run|gh workflow/u)
})

test('native package commands keep implicit publisher disabled', async () => {
  const packageScripts = await readFile(
    resolve(repoRoot, 'scripts/package-scripts/full-root-scripts.mjs'),
    'utf8'
  )
  assert.match(packageScripts, /package:mac[\s\S]+check:release[\s\S]+electron-vite build/u)
  assert.doesNotMatch(packageScripts, /package:mac[\s\S]+bun run build/u)
  assert.match(
    getFullRootScriptCommand('package:mac') ?? '',
    /runElectronBuilder\.mjs --mac --publish never(?: &&|$)/u
  )
  for (const commandName of ['package:mac', 'package:win', 'package:linux', 'package:dir']) {
    assert.match(
      getFullRootScriptCommand(commandName) ?? '',
      /runElectronBuilder\.mjs [^\n]+ --publish never/u,
      `${commandName} must never let electron-builder publish implicitly`
    )
  }
})

test('Windows release builds an assisted Setup installer with install mode and directory pages', async () => {
  const builderConfig = await readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8')

  assert.match(builderConfig, /^productName: VelarOS Desktop$/mu)
  assert.match(builderConfig, /^win:\n(?: {2}.*\n)*? {4}- target: nsis$/mu)
  assert.doesNotMatch(builderConfig, /^ {4}- target: portable$/mu)
  assert.match(builderConfig, /artifactName: VelarOS-Desktop-Setup-/u)
  assert.match(builderConfig, /^ {2}oneClick: false$/mu)
  assert.match(builderConfig, /^ {2}perMachine: false$/mu)
  assert.match(builderConfig, /^ {2}allowToChangeInstallationDirectory: true$/mu)
  assert.match(builderConfig, /^ {2}createDesktopShortcut: true$/mu)
  assert.match(builderConfig, /^ {2}createStartMenuShortcut: true$/mu)
  assert.match(builderConfig, /^ {2}shortcutName: VelarOS Desktop$/mu)
})

test('Desktop package and update artifacts use the full product name', async () => {
  const builderConfig = await readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8')

  assert.match(builderConfig, /artifactName: VelarOS-Desktop-.*-mac/u)
  assert.match(builderConfig, /^ {2}artifactName: VelarOS-Desktop-/mu)
})
