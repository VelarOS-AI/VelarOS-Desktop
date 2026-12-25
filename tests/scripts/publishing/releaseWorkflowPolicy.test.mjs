// 用途：锁定 Desktop 原生发布、手动 macOS Actions 和安装包配置边界。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

import { parse } from 'yaml'

import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'

import { pluginIds } from '../../../scripts/build/officialPlugins.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

test('Workbench native release keeps dependency provenance authenticated through staging', async () => {
  const workflow = parse(
    await readFile(resolve(repoRoot, '.github/workflows/release-workbench.yml'), 'utf8')
  )
  const native = workflow.jobs.native
  assert.equal(native.environment, 'release-candidates')
  assert.equal(native.env.GH_TOKEN, '${{ secrets.ONCE_BUILD_TOKEN }}')
  const provenanceSteps = native.steps.filter((step) => step.run?.includes('validate-source'))
  assert.equal(provenanceSteps.length, 2)
  for (const step of provenanceSteps) {
    assert.equal(step.env?.GH_TOKEN ?? native.env.GH_TOKEN, '${{ secrets.ONCE_BUILD_TOKEN }}')
  }
})

function evaluateWorkflowExpression(expression, context) {
  return runInNewContext(
    expression.slice(3, -3),
    { fromJSON: JSON.parse, cancelled: () => false, ...context },
    { timeout: 1000 }
  )
}

test('macOS Actions publishes only explicitly dispatched immutable native builds', async () => {
  const workflowDirectory = resolve(repoRoot, '.github/workflows')
  const workflow = parse(await readFile(resolve(workflowDirectory, 'release-mac.yml'), 'utf8'))
  assert.deepEqual(Object.keys(workflow.on).sort(), ['workflow_call', 'workflow_dispatch'])
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.channel.options, ['stable', 'canary'])
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  const job = workflow.jobs.release
  assert.equal(job['runs-on'], 'macos-26')
  assert.equal(job.env.VELAROS_DESKTOP_UPDATES, 'core')
  assert.equal(job.environment, 'release-candidates')
  for (const step of job.steps.filter((step) => step.uses)) {
    assert.match(step.uses, /@[a-f0-9]{40}$/u, 'actions must be pinned to reviewed commits')
  }
  const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
  assert.equal(
    checkout.with.ref,
    "${{ inputs.source_tag && format('refs/tags/{0}', inputs.source_tag) || github.sha }}"
  )
  assert.equal(checkout.with['persist-credentials'], false)
  const publishing = job.steps.find((step) => step.run?.includes('bun run release'))
  assert.match(publishing.run, /git rev-parse "refs\/tags\/\$RELEASE_SOURCE_TAG\^\{commit\}"/u)
  assert.match(publishing.run, /GITHUB_SHA="\$source_commit" bun run release/u)
  assert.match(publishing.run, /--check-only/u)
  assert.match(publishing.run, /--dry-run/u)
  assert.match(publishing.run, /--stage-only/u)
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

test('selected-platform release finalizes only after its immutable native builds', async () => {
  const workflow = parse(
    await readFile(resolve(repoRoot, '.github/workflows/release-desktop.yml'), 'utf8')
  )
  assert.deepEqual(Object.keys(workflow.on), ['workflow_dispatch'])
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.equal(workflow.jobs.mac.uses, './.github/workflows/release-mac.yml')
  assert.equal(workflow.jobs.mac.with.stage_only, true)
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.platforms.options, [
    'all',
    'windows',
    'macos',
  ])
  assert.equal(workflow.on.workflow_dispatch.inputs.platforms.default, 'all')
  for (const platforms of ['all', 'windows', 'macos']) {
    assert.equal(
      evaluateWorkflowExpression(workflow.jobs.mac.if, {
        inputs: { platforms, finalize_only: false },
      }),
      platforms !== 'windows'
    )
  }
  const native = workflow.jobs.native
  for (const platforms of ['all', 'windows', 'macos'])
    assert.equal(
      evaluateWorkflowExpression(native.if, { inputs: { platforms, finalize_only: false } }),
      platforms !== 'macos'
    )
  assert.equal(
    evaluateWorkflowExpression(native.if, { inputs: { platforms: 'all', finalize_only: true } }),
    false
  )
  assert.equal(native.strategy['fail-fast'], false)
  for (const [platforms, targets] of [
    ['all', ['win', 'linux']],
    ['windows', ['win']],
  ]) {
    assert.deepEqual(
      Array.from(
        evaluateWorkflowExpression(native.strategy.matrix.target, { inputs: { platforms } })
      ),
      targets
    )
  }
  for (const [target, runner, platform] of [
    ['win', 'windows-2022', 'win32-x64'],
    ['linux', 'ubuntu-22.04', 'linux-x64'],
  ]) {
    assert.equal(evaluateWorkflowExpression(native['runs-on'], { matrix: { target } }), runner)
    assert.equal(
      evaluateWorkflowExpression(native.env.PACKAGE_PLATFORM, { matrix: { target } }),
      platform
    )
  }
  const buildIndex = native.steps.findIndex((step) => step.run?.includes('package:$PACKAGE_TARGET'))
  assert.match(native.steps[buildIndex].run, /"package:\$PACKAGE_TARGET:both"/u)
  assert.equal(native.env.VELAROS_DESKTOP_UPDATES, 'core')
  assert.equal(native.steps[buildIndex].if, "${{ steps.staged.outputs.ready != 'true' }}")
  const probeIndex = native.steps.findIndex((step) => step.run?.includes('--check-staged-platform'))
  assert.ok(probeIndex >= 0 && probeIndex < buildIndex)
  const uploadIndex = native.steps.findIndex(
    (step) => step.name === 'Upload immutable native stage'
  )
  const windowIndex = native.steps.findIndex((step) => step.run?.includes('verifyNativeLaunch.mjs'))
  assert.ok(buildIndex < windowIndex && windowIndex < uploadIndex)
  assert.equal(native.steps[windowIndex].if, '${{ inputs.dry_run }}')
  assert.match(
    native.steps[windowIndex].run,
    /xvfb-run -a node scripts\/build\/verifyNativeLaunch/u
  )
  assert.match(native.steps[windowIndex].run, /else\s+node scripts\/build\/verifyNativeLaunch/u)
  const smokeIndex = native.steps.findIndex(
    (step) => step.run === 'bun test ./tests/scripts/publishing/nativeDesktopMedia.test.ts'
  )
  assert.ok(buildIndex < smokeIndex && smokeIndex < uploadIndex)
  assert.equal(native.steps[smokeIndex].env.VELAROS_TEST_DESKTOP_MEDIA, 'artifacts/desktop')
  assert.equal(native.steps[smokeIndex].if, native.steps[buildIndex].if)
  assert.match(native.steps[uploadIndex].run, /--stage-platform/u)
  assert.ok(buildIndex >= 0 && uploadIndex > buildIndex)
  const finalize = workflow.jobs.finalize
  assert.deepEqual(finalize.needs, ['mac', 'native'])
  for (const [platforms, mac, nativeResult, expected] of [
    ['all', 'success', 'success', true],
    ['all', 'skipped', 'success', false],
    ['windows', 'skipped', 'success', true],
    ['windows', 'skipped', 'failure', false],
    ['windows', 'failure', 'success', false],
    ['macos', 'success', 'skipped', true],
    ['macos', 'failure', 'skipped', false],
  ]) {
    assert.equal(
      evaluateWorkflowExpression(finalize.if, {
        inputs: { platforms, finalize_only: false, dry_run: false },
        needs: { mac: { result: mac }, native: { result: nativeResult } },
      }),
      expected
    )
  }
  assert.equal(workflow.on.workflow_dispatch.inputs.finalize_only.default, false)
  assert.match(finalize.steps[0].run, /\^\[a-f0-9\]\{40\}\$/u)
  const checkout = finalize.steps.find((step) => step.uses?.startsWith('actions/checkout@'))
  // 恢复时使用当前修复后的发布器，签名和归档仍绑定最初的构建提交。
  assert.equal(checkout.with.ref, '${{ github.sha }}')
  assert.equal(
    finalize.env.RELEASE_SOURCE_COMMIT,
    '${{ inputs.finalize_only && inputs.source_commit || github.sha }}'
  )
  const publisher = finalize.steps.find((step) => step.run?.includes('--finalize-staged'))
  assert.match(publisher.run, /--source-commit "\$RELEASE_SOURCE_COMMIT"/u)
  assert.equal(publisher.env.RELEASE_PLATFORMS, '${{ inputs.platforms }}')
  for (const [platforms, required] of [
    ['windows', ['win32-x64']],
    ['macos', ['darwin-arm64']],
    ['all', ['darwin-arm64', 'linux-x64', 'win32-x64']],
  ]) {
    const argumentsSent = execFileSync(
      'bash',
      ['--noprofile', '--norc', '-c', `node() { printf '%s\\n' "$@"; }\n${publisher.run}`],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          RELEASE_PLATFORMS: platforms,
          RELEASE_CHANNEL: 'stable',
          RELEASE_SOURCE_COMMIT: 'a'.repeat(40),
          GITHUB_REPOSITORY: 'VelarOS-AI/VelarOS-Desktop',
        },
      }
    )
      .trim()
      .split(/\r?\n/u)
    assert.deepEqual(
      argumentsSent.flatMap((argument, index) =>
        argument === '--require-staged-platform' ? [argumentsSent[index + 1]] : []
      ),
      required
    )
  }
  for (const job of [native, finalize]) {
    for (const step of job.steps) {
      if (step.run) assert.doesNotMatch(step.run, /\$\{\{/u)
      if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/u)
    }
  }
})

test('workflows cannot change repository visibility or expose publishing secrets to PRs', async () => {
  const workflowDirectory = resolve(repoRoot, '.github/workflows')
  for (const name of await readdir(workflowDirectory)) {
    if (!name.endsWith('.yml')) continue
    const source = await readFile(resolve(workflowDirectory, name), 'utf8')
    const workflow = parse(source)
    assert.doesNotMatch(source, /restore_private|restore-privacy|private=true|--visibility/u)
    assert.equal(workflow.on.pull_request_target, undefined)
    if (Object.hasOwn(workflow.on, 'pull_request') || Object.hasOwn(workflow.on, 'push')) {
      assert.doesNotMatch(source, /secrets\.|secrets:\s*inherit/u)
      assert.deepEqual(workflow.permissions, { contents: 'read' })
    }
  }
})

test('optional Actions backups cannot fail an already uploaded release', async () => {
  for (const [file, jobName] of [
    ['release-desktop.yml', 'native'],
    ['release-mac.yml', 'release'],
  ]) {
    const workflow = parse(await readFile(resolve(repoRoot, '.github/workflows', file), 'utf8'))
    const steps = workflow.jobs[jobName].steps
    const backup = steps.find(
      (step) =>
        step.uses?.startsWith('actions/upload-artifact@') &&
        step.with.path.includes('artifacts/desktop/')
    )
    assert.equal(backup['continue-on-error'], true)
    for (const step of steps.filter((candidate) => candidate !== backup)) {
      assert.notEqual(step['continue-on-error'], true, `${step.name} must remain blocking`)
    }
  }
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
  assert.match(packageScripts, /package:mac[\s\S]+electron-vite build[\s\S]+releaseSecurity\.mjs/u)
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

test('Windows release builds an assisted Setup installer with a directory page', async () => {
  const builderConfig = (await readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8')).replace(
    /\r\n/gu,
    '\n'
  )

  assert.match(builderConfig, /^productName: VelarOS$/mu)
  assert.match(builderConfig, /^win:\n(?: {2}.*\n)*? {4}- target: nsis$/mu)
  assert.doesNotMatch(builderConfig, /^ {4}- target: portable$/mu)
  assert.match(builderConfig, /artifactName: VelarOS-Setup-/u)
  assert.match(builderConfig, /^ {2}oneClick: false$/mu)
  assert.match(builderConfig, /^ {2}perMachine: false$/mu)
  assert.match(builderConfig, /^ {2}allowElevation: false$/mu)
  assert.match(builderConfig, /^ {2}allowToChangeInstallationDirectory: true$/mu)
  assert.match(builderConfig, /^ {2}createDesktopShortcut: true$/mu)
  assert.match(builderConfig, /^ {2}createStartMenuShortcut: true$/mu)
  assert.match(builderConfig, /^ {2}shortcutName: VelarOS$/mu)
})

test('Desktop package and update artifacts use the full product name', async () => {
  const builderConfig = await readFile(resolve(repoRoot, 'electron-builder.yml'), 'utf8')

  assert.match(builderConfig, /artifactName: VelarOS-.*-mac/u)
  assert.match(builderConfig, /^ {2}artifactName: VelarOS-/mu)
})

test('Desktop only uploads current official archives and excludes stale local tool tarballs', async () => {
  for (const workflow of ['release-desktop', 'release-mac']) {
    const yaml = parse(
      await readFile(resolve(repoRoot, '.github/workflows/' + workflow + '.yml'), 'utf8')
    )
    const paths = Object.values(yaml.jobs)
      .flatMap((job) => job.steps ?? [])
      .map((step) => step.with?.path)
      .find((path) => path?.includes('artifacts/plugins/manifest-'))
    assert.deepEqual(
      paths.trim().split('\n').sort(),
      [
        ...pluginIds.map((id) => 'artifacts/plugins/' + id + '-*.tar.gz'),
        'artifacts/plugins/manifest-*.json',
      ].sort()
    )
  }
})
