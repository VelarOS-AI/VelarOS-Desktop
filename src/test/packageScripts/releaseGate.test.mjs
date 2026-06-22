/**
 * @test-meta
 * title: 发布门禁脚本注册
 * summary: 根脚本元测试：发布门禁在脚本注册表中的登记契约。
 * area: meta
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import { getFullRootScriptCommand } from '../../../scripts/package-scripts/full-root-scripts.mjs'
import { getScriptMetadata } from '../../../scripts/package-scripts/registry.mjs'

test('release 1.0 root gate is registered as one reproducible command', () => {
  assert.equal(
    getFullRootScriptCommand('release:1.0'),
    [
      'bun run typecheck',
      'npm --workspace @velaros/workspace run preflight:1.0',
      'bun --conditions=source packages/arch-guard/src/bin.ts run --changed --no-baseline',
      'git diff --check',
    ].join(' && ')
  )

  const metadata = getScriptMetadata('velaros-desktop', 'release:1.0')
  assert.equal(metadata.category, 'quality')
  assert.equal(metadata.audience, 'release')
  assert.equal(metadata.source, 'root')
  assert.match(metadata.summary, /1\.0/)
})

test('dev startup profile is registered as a reproducible measurement command', () => {
  assert.equal(
    getFullRootScriptCommand('dev:startup-profile'),
    'node scripts/devStartupProfile.mjs'
  )

  const metadata = getScriptMetadata('velaros-desktop', 'dev:startup-profile')
  assert.equal(metadata.category, 'dev')
  assert.equal(metadata.audience, 'rare')
  assert.equal(metadata.source, 'root')
  assert.match(metadata.summary, /启动/)
})

test('context attention replay harness is registered as a reproducible research command', () => {
  assert.equal(
    getFullRootScriptCommand('context:replay'),
    'bun --conditions=source scripts/contextAttentionReplay.ts'
  )

  const metadata = getScriptMetadata('velaros-desktop', 'context:replay')
  assert.equal(metadata.category, 'test')
  assert.equal(metadata.audience, 'ai')
  assert.equal(metadata.source, 'root')
  assert.match(metadata.summary, /context attention/i)
})

test('context attention benchmark is registered as a reproducible research command', () => {
  assert.equal(
    getFullRootScriptCommand('context:benchmark'),
    'bun --conditions=source scripts/contextAttentionBenchmark.ts'
  )

  const metadata = getScriptMetadata('velaros-desktop', 'context:benchmark')
  assert.equal(metadata.category, 'test')
  assert.equal(metadata.audience, 'ai')
  assert.equal(metadata.source, 'root')
  assert.match(metadata.summary, /benchmark/i)
})

test('root build script packages all bundled cross-platform runtimes', () => {
  assert.equal(
    getFullRootScriptCommand('build'),
    [
      'bun run check',
      'electron-vite build',
      'node scripts/packageCodeGraphResources.mjs',
      'node scripts/packageMarkItDownResources.mjs',
      'node scripts/packageCloakBrowserResources.mjs',
      'node scripts/packageComputerUseResources.mjs',
    ].join(' && ')
  )
})

test('root script runner forwards termination signals to the child process group', () => {
  const runnerSource = readFileSync(
    resolve(import.meta.dirname, '../../../scripts/package-scripts/run.mjs'),
    'utf8'
  )

  assert.match(runnerSource, /detached:\s*process\.platform\s*!==\s*'win32'/u)
  assert.match(runnerSource, /process\.once\('SIGTERM',\s*\(\)\s*=>\s*terminateChild\('SIGTERM'\)\)/u)
  assert.match(runnerSource, /process\.once\('SIGINT',\s*\(\)\s*=>\s*terminateChild\('SIGINT'\)\)/u)
  assert.match(runnerSource, /process\.kill\(-child\.pid,\s*signal\)/u)
  assert.match(runnerSource, /process\.kill\(-child\.pid,\s*'SIGKILL'\)/u)
})

test('fast dev launcher cleans stale detached electron process groups on restart', () => {
  const devFastSource = readFileSync(
    resolve(import.meta.dirname, '../../../scripts/devFast.mjs'),
    'utf8'
  )

  assert.match(devFastSource, /DevFastElectronPidFile/u)
  assert.match(devFastSource, /cleanupStaleElectronProcessGroup/u)
  assert.match(devFastSource, /writeFile\(DevFastElectronPidFile,\s*String\(child\.pid\)/u)
  assert.match(devFastSource, /rm\(DevFastElectronPidFile,\s*\{\s*force:\s*true/u)
  assert.match(devFastSource, /process\.kill\(-pid,\s*'SIGTERM'\)/u)
  assert.match(devFastSource, /process\.kill\(-pid,\s*'SIGKILL'\)/u)
})
