// 用途：锁定 Release workflow 的手动确认、第三方 Action SHA 和最小 secret 暴露边界。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getFullRootScriptCommand } from '../package-scripts/full-root-scripts.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

test('release workflow keeps macOS local, pins actions, and exposes release credentials narrowly', async () => {
  const workflow = await readFile(resolve(repoRoot, '.github/workflows/release.yml'), 'utf8')
  assert.match(workflow, /^on:\n {2}workflow_dispatch:/mu)
  assert.doesNotMatch(workflow, /^ {2}push:/mu)
  assert.match(
    workflow,
    / {6}confirm_upload:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false/u
  )
  assert.match(
    workflow,
    / {6}replace_existing:\n {8}description: [^\n]+\n {8}type: boolean\n {8}default: false/u
  )
  assert.match(workflow, /if: \$\{\{ !inputs\.dry_run && !inputs\.confirm_upload \}\}/u)
  const actionReferences = [...workflow.matchAll(/uses:\s+([^\s#]+)(?:\s+#\s*(v\d+))?/gu)]
  assert.ok(actionReferences.length > 0)
  for (const [, reference, versionComment] of actionReferences) {
    assert.match(reference, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[a-f0-9]{40}$/u)
    assert.match(versionComment ?? '', /^v\d+$/u)
  }

  assert.match(workflow, /name: Check immutable versions before native builds/u)
  assert.match(workflow, /args\+=\(--replace-existing\)/u)
  assert.match(
    workflow,
    /software_needed: \$\{\{ steps\.release-plan\.outputs\.software_needed \}\}/u
  )
  assert.match(
    workflow,
    /plugins_needed: \$\{\{ steps\.release-plan\.outputs\.plugins_needed \}\}/u
  )
  assert.match(workflow, /if: \$\{\{ needs\.release-gate\.outputs\.software_needed == 'true' \}\}/u)
  assert.match(workflow, /if: \$\{\{ needs\.release-gate\.outputs\.plugins_needed == 'true' \}\}/u)

  const packageSoftware = workflow.slice(
    workflow.indexOf('  package-software:'),
    workflow.indexOf('  package-plugins:')
  )
  assert.doesNotMatch(packageSoftware, /macos-|darwin-arm64/u)
  assert.match(packageSoftware, /windows-latest/u)
  assert.match(packageSoftware, /ubuntu-latest/u)
  assert.doesNotMatch(packageSoftware, /secrets\.(?:CSC_|APPLE_)/u)
  assert.doesNotMatch(packageSoftware, /VELAROS_RELEASE_REPO_TOKEN/u)

  const packageScripts = await readFile(
    resolve(repoRoot, 'scripts/package-scripts/full-root-scripts.mjs'),
    'utf8'
  )
  assert.match(packageScripts, /package:mac[\s\S]+release:1\.0[\s\S]+electron-vite build/u)
  assert.doesNotMatch(packageScripts, /package:mac[\s\S]+bun run build/u)
  for (const commandName of ['package:mac', 'package:win', 'package:linux', 'package:dir']) {
    assert.match(
      getFullRootScriptCommand(commandName) ?? '',
      /electron-builder [^\n]+ --publish never/u,
      `${commandName} must never let electron-builder publish implicitly in CI`
    )
  }
  assert.match(packageScripts, /release:1\.0[\s\S]+check:component-library[\s\S]+check:schemas/u)
  const releaseGateCommand = getFullRootScriptCommand('release:1.0')
  assert.ok(releaseGateCommand)
  assert.ok(
    releaseGateCommand.indexOf('preflight:1.0') < releaseGateCommand.indexOf('check:schemas'),
    'workspace preflight must build @velaros/core before schema checks import browser tools'
  )
  const dispatcher = await readFile(
    resolve(repoRoot, 'scripts/publishing/dispatchReleaseCandidates.mjs'),
    'utf8'
  )
  assert.ok(
    dispatcher.indexOf('await stageMacReleaseCandidates(') <
      dispatcher.indexOf("await command('gh', ["),
    'macOS must be staged locally before dispatching Windows/Linux builds'
  )
  const workspacePreflight = await readFile(
    resolve(repoRoot, 'scripts/workspace/preflight-1-0.mjs'),
    'utf8'
  )
  assert.match(workspacePreflight, /process\.platform === 'win32' \? 'npm\.cmd' : 'npm'/u)
  assert.match(workspacePreflight, /result\.error/u)

  const packagePlugins = workflow.slice(
    workflow.indexOf('  package-plugins:'),
    workflow.indexOf('  merge-plugin-manifests:')
  )
  assert.match(
    packagePlugins,
    /buildResourcePlugins\.mjs \$\{\{ needs\.release-gate\.outputs\.plugin_ids \}\}/u
  )
  assert.match(packagePlugins, /actions\/setup-python@[a-f0-9]{40} # v6/u)
  assert.match(packagePlugins, /python-version: '3\.13'/u)
  assert.match(packagePlugins, /VELAROS_MARKITDOWN_PYTHON: python/u)
  assert.doesNotMatch(packagePlugins, /macos-|darwin-arm64/u)
  assert.doesNotMatch(packagePlugins, /\$\{\{\s*(?:secrets|vars)\./u)

  const publishJob = workflow.slice(workflow.indexOf('  publish-candidates:'))
  assert.match(publishJob, /\n {4}environment: release-candidates\n/u)
  assert.match(publishJob, /name: Upload immutable Desktop prerelease candidate/u)
  assert.match(publishJob, /name: Upload immutable plugin prerelease candidates/u)
  assert.equal((publishJob.match(/secrets\.VELAROS_RELEASE_REPO_TOKEN/gu) ?? []).length, 2)
  assert.equal((publishJob.match(/Real uploads require confirm_upload=true/gu) ?? []).length, 2)
  assert.equal((publishJob.match(/--require-staged-platform darwin-arm64/gu) ?? []).length, 2)
  const catalogUploadStart = publishJob.indexOf(
    '      - name: Preserve candidate catalog for admin import'
  )
  assert.ok(catalogUploadStart > 0)
  assert.doesNotMatch(publishJob.slice(catalogUploadStart), /\$\{\{\s*(?:secrets|vars)\./u)
})
