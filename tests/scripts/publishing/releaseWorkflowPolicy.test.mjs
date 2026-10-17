// 用途：锁定 Desktop 原生发布、手动 macOS Actions 和安装包配置边界。
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

test('macOS Actions publishes only explicitly dispatched immutable native builds', async () => {
  const workflowDirectory = resolve(repoRoot, '.github/workflows')
  assert.deepEqual(await readdir(workflowDirectory), ['release-mac.yml'])
  const workflow = parse(await readFile(resolve(workflowDirectory, 'release-mac.yml'), 'utf8'))
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch'])
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.channel.options, ['stable', 'canary'])
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  const job = workflow.jobs.release
  assert.equal(job['runs-on'], 'macos-15')
  assert.equal(job.environment, 'release-candidates')
  for (const step of job.steps.filter((step) => step.uses)) {
    assert.match(step.uses, /@[a-f0-9]{40}$/u, 'actions must be pinned to reviewed commits')
  }
  const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
  assert.equal(checkout.with.ref, '${{ github.sha }}')
  assert.equal(checkout.with['persist-credentials'], false)
  const publishing = job.steps.find((step) => step.run?.includes('bun run release'))
  assert.match(publishing.run, /--check-only/u)
  assert.match(publishing.run, /--dry-run/u)
  assert.doesNotMatch(publishing.run, /--replace-existing/u)
  assert.equal(
    publishing.env.VELAROS_RELEASE_REPO_TOKEN,
    '${{ secrets.VELAROS_RELEASE_REPO_TOKEN }}'
  )
  for (const step of job.steps.filter((step) => step.run)) {
    assert.doesNotMatch(step.run, /\$\{\{/u, 'shell inputs must pass through environment variables')
  }
  const cleanup = job.steps.find((step) => step.name === 'Remove signing material')
  assert.equal(cleanup.if, '${{ always() }}')
  assert.match(cleanup.run, /security delete-keychain/u)
  assert.match(cleanup.run, /VelarOS_Developer_ID.provisionprofile/u)
})

test('the public release entry stages and finalizes macOS entirely on the local host', async () => {
  const packageJson = JSON.parse(await readFile(resolve(repoRoot, 'package.json'), 'utf8'))
  assert.equal(packageJson.scripts.release, 'node scripts/publishing/releaseLocalMacCandidates.mjs')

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
  const builderConfig = (await readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8')).replace(
    /\r\n/gu,
    '\n'
  )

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
