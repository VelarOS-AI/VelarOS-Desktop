import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AppError } from '@velaros-ai/core/error'

import { buildCommandSandboxSpawnSpec } from '@main/kernel/commands/CommandSandbox'

const ShellSpec = { file: '/bin/sh', args: ['-lc', 'pwd'] }

void test('Desktop forwards an explicit Windows confinement provider', () => {
  const result = buildCommandSandboxSpawnSpec(ShellSpec, {
    mode: 'workspace-write',
    platform: 'win32',
    writeRoots: ['/workspace'],
    homeDir: '',
    provider: {
      confine: (request) => ({
        spec: { file: 'host.exe', args: [request.spec.file, ...request.spec.args] },
        evidence: {
          mode: request.policy.mode,
          enforcement: 'full',
          backend: 'host',
          reason: 'test-provider',
          writableRoots: ['/workspace'],
        },
      }),
    },
  })
  assert.equal(result.spec.file, 'host.exe')
  assert.equal(result.sandboxed, true)
})

void test('a partial provider cannot satisfy the workspace isolation contract', () => {
  assert.throws(() => buildCommandSandboxSpawnSpec(ShellSpec, {
    mode: 'workspace-write', platform: 'win32', writeRoots: ['/workspace'], homeDir: '',
    provider: { confine: ({ spec, policy }) => ({
      spec, evidence: { mode: policy.mode, enforcement: 'partial', backend: 'host',
        reason: 'missing-filesystem-boundary', writableRoots: [] },
    }) },
  }), /完整进程约束/)
})

void test('Desktop system commands report explicit full access instead of a fictional sandbox', () => {
  const result = buildCommandSandboxSpawnSpec(ShellSpec, {
    mode: 'off',
    platform: 'win32',
  })

  assert.deepEqual(result.spec, ShellSpec)
  assert.equal(result.sandboxed, false)
  assert.deepEqual(result.evidence, {
    mode: 'danger-full-access',
    enforcement: 'none',
    backend: 'none',
    reason: 'explicit-danger-full-access',
    writableRoots: [],
  })
})

void test('Desktop policy is carried into the shared Seatbelt backend with observable roots', () => {
  const options = {
    mode: 'workspace-write' as const,
    platform: 'darwin' as const,
    sandboxExecAvailable: true,
    sandboxExecPath: '/usr/bin/sandbox-exec',
    writeRoots: ['./workspace-fixture'],
    homeDir: '',
    tempDir: '/tmp',
    network: false,
  }
  const result = buildCommandSandboxSpawnSpec(ShellSpec, options)

  assert.equal(result.sandboxed, true)
  assert.equal(result.evidence.backend, 'seatbelt')
  assert.equal(result.evidence.enforcement, 'full')
  assert.ok(result.evidence.writableRoots.some((root) => root.endsWith('/workspace-fixture')))
  assert.ok(result.profile?.includes('(deny network*)'))
  assert.deepEqual(result.spec.args.slice(-3), ['/bin/sh', '-lc', 'pwd'])
})

void test('Desktop cannot silently downgrade a requested confined process', () => {
  assert.throws(
    () =>
      buildCommandSandboxSpawnSpec(ShellSpec, {
        mode: 'read-only',
        platform: 'win32',
      }),
    (error: unknown) =>
      error instanceof AppError && error.code === 'SYSTEM_PROCESS_CONFINEMENT_UNAVAILABLE'
  )
})
