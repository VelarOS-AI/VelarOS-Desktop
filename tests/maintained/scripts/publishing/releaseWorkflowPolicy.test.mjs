// 用途：锁定 Desktop 三平台与插件独立通道、发布凭据边界和单一 release 入口。
import assert from 'node:assert/strict'
import { readFile as readRawFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getFullRootScriptCommand } from '../../../../scripts/package-scripts/full-root-scripts.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')

async function readFile(...arguments_) {
  const value = await readRawFile(...arguments_)
  return typeof value === 'string' ? value.replace(/\r\n/gu, '\n') : value
}

function assertPinnedActions(workflow) {
  const actionReferences = [...workflow.matchAll(/uses:\s+([^\s#]+)(?:\s+#\s*(v\d+))?/gu)]
  assert.ok(actionReferences.length > 0)
  for (const [, reference, versionComment] of actionReferences) {
    assert.match(reference, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[a-f0-9]{40}$/u)
    assert.match(versionComment ?? '', /^v\d+$/u)
  }
}

test('Desktop release finalizes every available platform independently and excludes plugins', async () => {
  const workflow = await readFile(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8')
  assert.match(workflow, /^name: Release Desktop$/mu)
  assert.match(workflow, /^on:\n {2}workflow_dispatch:/mu)
  assert.doesNotMatch(workflow, /^ {2}push:/mu)
  assertPinnedActions(workflow)

  assert.match(
    workflow,
    /software_needed: \$\{\{ steps\.release-plan\.outputs\.software_needed \}\}/u
  )
  assert.doesNotMatch(workflow, /plugins_needed:|plugin_ids:/u)
  assert.match(workflow, / {2}release-windows:\n {4}name: Windows release channel/u)
  assert.match(workflow, / {2}release-linux:\n {4}name: Linux release channel/u)
  assert.match(workflow, /group: release-win32-x64-/u)
  assert.match(workflow, /group: release-linux-x64-/u)
  assert.match(workflow, /--stage-platform win32-x64/u)
  assert.match(workflow, /--stage-platform linux-x64/u)
  assert.equal(
    (workflow.match(/VELAROS_DESKTOP_UPDATE_CHANNEL: \$\{\{ inputs\.channel \}\}/gu) ?? []).length,
    2
  )
  assert.match(workflow, /--plan artifacts\/release-metadata\/release-build-plan\.json --channel/u)
  assert.doesNotMatch(workflow, /--require-staged-platform/u)
  assert.match(workflow, /--finalize-staged\n {12}--kind software/u)
  assert.doesNotMatch(workflow, /buildResourcePlugins|packagePluginArtifacts|--kind plugins/u)
  assert.doesNotMatch(workflow, /runs-on: macos-/u)
  assert.doesNotMatch(workflow, /secrets\.(?:CSC_|APPLE_)/u)
  assert.match(workflow, /name: Finalize available Desktop platforms and deploy catalog/u)
  assert.doesNotMatch(workflow, /needs\.release-windows\.result == 'success'/u)
  assert.doesNotMatch(workflow, /needs\.release-linux\.result == 'success'/u)
})

test('plugin workflow skips by plugin id and never mixes Desktop assets', async () => {
  const workflow = await readFile(
    resolve(repoRoot, '.github/workflows/release-plugins.yml'),
    'utf8'
  )
  assert.match(workflow, /^name: Release Plugins$/mu)
  assert.match(
    workflow,
    /plugins_needed: \$\{\{ steps\.release-plan\.outputs\.plugins_needed \}\}/u
  )
  assert.match(workflow, /plugin_ids: \$\{\{ steps\.release-plan\.outputs\.plugin_ids \}\}/u)
  assert.match(
    workflow,
    /if: \$\{\{ needs\.plugin-release-gate\.outputs\.plugins_needed == 'true' \}\}/u
  )
  assert.match(workflow, /name: Build only changed Windows plugins/u)
  assert.match(workflow, /name: Build only changed Linux plugins/u)
  assert.equal(
    (
      workflow.match(
        /buildResourcePlugins\.mjs\n {10}\$\{\{ needs\.plugin-release-gate\.outputs\.plugin_ids \}\}/gu
      ) ?? []
    ).length,
    2
  )
  assert.match(workflow, /--stage-platform win32-x64/u)
  assert.match(workflow, /--stage-platform linux-x64/u)
  assert.match(workflow, /--finalize-staged\n {12}--kind plugins/u)
  assert.match(workflow, /for plugin_id in \$PLUGIN_IDS/u)
  assert.equal((workflow.match(/--plugin-id "\$plugin_id"/gu) ?? []).length, 1)
  assert.doesNotMatch(workflow, /package:win|package:linux|--kind software|--installers-dir/u)
  assert.doesNotMatch(workflow, /replace_existing/u)
  assertPinnedActions(workflow)
})

test('staged plugin recovery is independent from the Desktop package version', async () => {
  const workflow = await readFile(
    resolve(repoRoot, '.github/workflows/finalize-staged-release.yml'),
    'utf8'
  )
  assert.match(workflow, /RELEASE_KIND: \$\{\{ inputs\.kind \}\}/u)
  assert.match(workflow, /if \[\[ "\$RELEASE_KIND" = "software" \]\]; then/u)
  assert.match(workflow, /current_version=.*source_version=/su)
  assert.match(workflow, /if \[\[ "\$RELEASE_KIND" = "plugins" \]\]; then/u)
})

test('one public release entry dispatches Desktop and plugin workflows selectively', async () => {
  const packageJson = JSON.parse(await readFile(resolve(repoRoot, 'package.json'), 'utf8'))
  assert.equal(
    packageJson.scripts.release,
    'node scripts/package-scripts/run.mjs release:one-click'
  )
  assert.equal(packageJson.scripts['release:mac'], undefined)
  assert.equal(packageJson.scripts['release:one-click'], undefined)

  const dispatcher = await readFile(
    resolve(repoRoot, 'scripts/publishing/dispatchReleaseCandidates.mjs'),
    'utf8'
  )
  assert.ok(
    dispatcher.indexOf('await stageMacReleaseCandidates(') <
      dispatcher.indexOf("workflow: 'release.yml'"),
    'macOS staged assets must exist before Desktop CI channels start'
  )
  assert.match(dispatcher, /workflow: 'release\.yml'/u)
  assert.match(dispatcher, /workflow: 'release-plugins\.yml'/u)
  assert.match(dispatcher, /changedPluginIds\.length > 0/u)
  assert.match(dispatcher, /all plugin versions already complete; skipped plugin workflow/u)
  assert.match(dispatcher, /APPLE_KEYCHAIN_PROFILE\?\.trim\(\) \|\| 'velaros-notary'/u)
  assert.doesNotMatch(
    dispatcher,
    /notarytool[\s\S]+history/u,
    'release preflight must not read Keychain credentials before the actual notarization step'
  )
})

test('native package commands keep implicit publisher disabled', async () => {
  const packageScripts = await readFile(
    resolve(repoRoot, 'scripts/package-scripts/full-root-scripts.mjs'),
    'utf8'
  )
  assert.match(packageScripts, /package:mac[\s\S]+release:1\.0[\s\S]+electron-vite build/u)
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
  assert.match(
    builderConfig,
    /^ {2}artifactName: VelarOS-Desktop-Setup-\$\{version\}-\$\{arch\}\.\$\{ext\}$/mu
  )
  assert.match(builderConfig, /^ {2}oneClick: false$/mu)
  assert.match(builderConfig, /^ {2}perMachine: false$/mu)
  assert.match(builderConfig, /^ {2}allowToChangeInstallationDirectory: true$/mu)
  assert.match(builderConfig, /^ {2}createDesktopShortcut: true$/mu)
  assert.match(builderConfig, /^ {2}createStartMenuShortcut: true$/mu)
  assert.match(builderConfig, /^ {2}shortcutName: VelarOS Desktop$/mu)
})

test('Desktop package and update artifacts use the full product name', async () => {
  const builderConfig = await readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8')

  assert.match(
    builderConfig,
    /^ {2}artifactName: VelarOS-Desktop-\$\{version\}-\$\{arch\}-mac\.\$\{ext\}$/mu
  )
  assert.match(
    builderConfig,
    /^ {2}artifactName: VelarOS-Desktop-\$\{version\}-\$\{arch\}\.\$\{ext\}$/mu
  )
})
