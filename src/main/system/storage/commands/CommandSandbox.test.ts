import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { describe, test } from 'node:test'

import { buildCommandSandboxSpawnSpec } from './CommandSandbox'

void describe('cross-platform command sandbox', () => {
  const shellSpec = { file: '/bin/sh', args: ['-lc', 'echo ok'] }

  void test('wraps Linux workspace commands with bubblewrap', () => {
    const result = buildCommandSandboxSpawnSpec(shellSpec, {
      mode: 'workspace-write',
      platform: 'linux',
      bubblewrapAvailable: true,
      bubblewrapPath: '/usr/bin/bwrap',
      writeRoots: [process.cwd()],
      tempDir: tmpdir(),
      network: false,
    })

    assert.equal(result.sandboxed, true)
    assert.equal(result.reason, 'enforced')
    assert.equal(result.spec.file, '/usr/bin/bwrap')
    for (const argument of [
      '--die-with-parent',
      '--ro-bind',
      '--bind',
      process.cwd(),
      '--unshare-net',
      '--',
      '/bin/sh',
    ])
      assert.equal(result.spec.args.includes(argument), true, argument)
  })

  void test('reports missing Linux sandbox support without pretending enforcement', () => {
    const result = buildCommandSandboxSpawnSpec(shellSpec, {
      mode: 'workspace-write',
      platform: 'linux',
      bubblewrapAvailable: false,
    })

    assert.deepEqual(result, {
      spec: shellSpec,
      sandboxed: false,
      reason: 'bubblewrap-unavailable',
    })
  })

  void test('keeps Windows explicitly marked as unsupported', () => {
    const result = buildCommandSandboxSpawnSpec(shellSpec, {
      mode: 'workspace-write',
      platform: 'win32',
    })

    assert.equal(result.sandboxed, false)
    assert.equal(result.reason, 'unsupported-platform')
  })
})
