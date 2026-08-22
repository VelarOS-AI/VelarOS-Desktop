import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { AgentModLoader, type AgentModHostProfile } from '@velaros-ai/agent'
import type { KernelPermissionBroker } from '@velaros-ai/kernel/contracts/abi'

import { loadExternalModHookBindings } from '../../../../../src/main/kernel/ExternalModHookBindings'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function createPack(handlerSource: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-external-hook-'))
  temporaryDirectories.push(directory)
  await writeFile(join(directory, 'hook.mjs'), handlerSource, 'utf8')
  return directory
}

function createEnvelope(options: {
  event?: 'tool-call:before' | 'turn-context:assemble'
  permissions?: readonly string[]
}) {
  const event = options.event ?? 'tool-call:before'
  return {
    module: {
      id: 'test.external-hooks',
      version: '1.0.0',
      apiVersion: 1,
      provides: ['velaros.agent'],
      requires: [],
      optionalRequires: [],
      permissions: options.permissions ?? ['agent:hooks', 'process:exec', 'process:exec:unsafe'],
      // command handler 自己声明载体；Kernel module.isolation 不表示逐调用子进程。
      isolation: 'worker',
    },
    agent: {
      id: 'test.external-hooks',
      version: '1.0.0',
      manifestSchemaVersion: 1,
      engines: { velaros: '^1.0.0', agent: '^1.0.0' },
      trust: 'local-dev',
      requiredAxes: ['hooks'],
      contributes: {
        hooks: [
          {
            id: 'probe',
            event,
            matcher: event === 'tool-call:before' ? { toolNames: ['probe:target'] } : undefined,
            timeoutMs: 2_000,
            handler: {
              type: 'command',
              entry: 'hook.mjs',
              permissions: ['process:exec:unsafe'],
            },
          },
        ],
      },
    },
    ui: null,
  }
}

function createPermissionPort() {
  const requested: string[] = []
  const broker: KernelPermissionBroker = {
    request: async ({ permission }) => {
      requested.push(permission)
      return { status: 'granted' }
    },
  }
  return {
    requested,
    port: {
      broker,
    },
  }
}

const host: AgentModHostProfile = {
  hostId: 'desktop-test',
  velarosVersion: '1.0.0',
  agentApiVersion: '1.0.0',
  supportedAxes: ['hooks'],
  allowedTrustLevels: ['local-dev'],
}

describe('external Mod Hook bindings', () => {
  it('外部 command 与编译期 binding 进入同一 Loader / matcher / outcome 管线', async () => {
    const directory = await createPack(`
      let input = ''
      process.stdin.setEncoding('utf8')
      process.stdin.on('data', (chunk) => { input += chunk })
      process.stdin.on('end', () => {
        const payload = JSON.parse(input)
        process.stdout.write(JSON.stringify({ args: { hookId: payload.context.hookId } }))
      })
    `)
    const envelope = createEnvelope({})
    const permissions = createPermissionPort()
    const bindings = await loadExternalModHookBindings({
      packDirectory: directory,
      envelope,
      permissions: permissions.port,
    })
    const loader = new AgentModLoader({ host })
    const report = loader.load([
      {
        source: 'pack',
        origin: directory,
        manifest: envelope.agent,
        bindings,
      },
    ])

    assert.deepEqual(report.rejected, [])
    const skipped = await loader.hooks.dispatchToolCallBefore({
      toolCallId: 'skip',
      toolName: 'probe:other',
      args: {},
      sessionId: null,
    })
    const matched = await loader.hooks.dispatchToolCallBefore({
      toolCallId: 'match',
      toolName: 'probe:target',
      args: {},
      sessionId: null,
    })

    assert.deepEqual(skipped, {})
    assert.deepEqual(matched.args, { hookId: 'probe' })
    assert.deepEqual(permissions.requested, ['agent:hooks', 'process:exec', 'process:exec:unsafe'])
  })

  it('turn-context Hook 走异步宿主入口，不用 spawnSync 阻塞主进程', async () => {
    const directory = await createPack(`
      let input = ''
      process.stdin.setEncoding('utf8')
      process.stdin.on('data', (chunk) => { input += chunk })
      process.stdin.on('end', () => {
        JSON.parse(input)
        process.stdout.write(JSON.stringify({ append: [{ id: 'external', text: 'context' }] }))
      })
    `)
    const envelope = createEnvelope({ event: 'turn-context:assemble' })
    const permissions = createPermissionPort()
    const bindings = await loadExternalModHookBindings({
      packDirectory: directory,
      envelope,
      permissions: permissions.port,
    })
    const loader = new AgentModLoader({ host })
    loader.load([
      {
        source: 'pack',
        origin: directory,
        manifest: envelope.agent,
        bindings,
      },
    ])

    const outcome = await loader.hooks.dispatchTurnContextAssembleAsync({
      stableSegments: [],
      dynamicSegments: [],
    })

    assert.deepEqual(outcome.append, [
      {
        id: 'test.external-hooks.external',
        text: 'context',
      },
    ])
    assert.deepEqual(permissions.requested, ['agent:hooks', 'process:exec', 'process:exec:unsafe'])
  })

  it('外部 Hook 未在 module.permissions 声明必需权限时拒载', async () => {
    const directory = await createPack('process.stdout.write("{}")')
    const envelope = createEnvelope({ permissions: ['process:exec'] })
    const permissions = createPermissionPort()

    await assert.rejects(
      loadExternalModHookBindings({
        packDirectory: directory,
        envelope,
        permissions: permissions.port,
      }),
      /agent:hooks/u
    )
  })

  it('command Hook 不消费退役的 module.isolation HostBridge 语义', async () => {
    const directory = await createPack('process.stdout.write("{}")')
    for (const isolation of ['in-process', 'worker', 'remote', 'sidecar'] as const) {
      const envelope = createEnvelope({})
      envelope.module.isolation = isolation
      const permissions = createPermissionPort()
      const bindings = await loadExternalModHookBindings({
        packDirectory: directory,
        envelope,
        permissions: permissions.port,
      })
      assert.ok(bindings.hooks?.probe)
    }
  })

  it('外部 Hook entry 拒绝通过符号链接越出 Mod 包', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-external-hook-pack-'))
    const outsideDirectory = await mkdtemp(join(tmpdir(), 'velaros-external-hook-outside-'))
    temporaryDirectories.push(directory, outsideDirectory)
    const outsideEntry = join(outsideDirectory, 'outside.mjs')
    await writeFile(outsideEntry, 'process.stdout.write("{}")', 'utf8')
    await symlink(outsideEntry, join(directory, 'hook.mjs'))
    const envelope = createEnvelope({})
    const permissions = createPermissionPort()

    await assert.rejects(
      loadExternalModHookBindings({
        packDirectory: directory,
        envelope,
        permissions: permissions.port,
      }),
      /entry 越出了 Mod 包边界/u
    )
  })
})
