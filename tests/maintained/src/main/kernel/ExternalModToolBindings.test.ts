import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'

import {
  AgentModLoader,
  type AgentModHostProfile,
  createAgentModSurfaceSnapshot,
} from '@velaros-ai/agent'
import type { KernelPermissionBroker } from '@velaros-ai/kernel/contracts/abi'
import JSZip from 'jszip'

import { loadExternalModToolBindings } from '../../../../../src/main/kernel/ExternalModToolBindings'
import { createDesktopAgentModPackReader } from '../../../../../src/main/storage/kernel/AgentModPackStore'
import { VelarModArchiveImporter } from '../../../../../src/main/storage/kernel/VelarModArchive'

const temporaryDirectories: string[] = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function createPack(handlerSource: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-external-tool-'))
  temporaryDirectories.push(directory)
  await writeFile(join(directory, 'tool.mjs'), handlerSource, 'utf8')
  return directory
}

function createEnvelope(
  options: {
    modulePermissions?: readonly string[]
    declarationPermissions?: readonly string[]
    handlerPermissions?: readonly string[]
    entry?: string
    inputSchema?: Record<string, unknown>
  } = {}
) {
  return {
    module: {
      id: 'test.external-tools',
      version: '1.0.0',
      apiVersion: 1,
      provides: ['velaros.agent'],
      requires: [],
      optionalRequires: [],
      permissions: options.modulePermissions ?? [
        'agent:tools',
        'process:exec',
        'fs:read',
        'network',
      ],
      // command handler 不消费该字段；刻意用 worker 防止误绑退役 HostBridge 语义。
      isolation: 'worker',
    },
    agent: {
      id: 'test.external-tools',
      version: '1.0.0',
      manifestSchemaVersion: 1,
      engines: { velaros: '^1.0.0', agent: '^1.0.0' },
      trust: 'local-dev',
      requiredAxes: ['tools'],
      contributes: {
        toolCategories: [
          {
            id: 'external-probe',
            label: 'External probe',
          },
        ],
        tools: [
          {
            name: 'external.probe:run',
            categoryId: 'external-probe',
            summary: 'Run a bounded external probe.',
            readOnly: false,
            permissions: options.declarationPermissions ?? ['fs:read'],
            inputSchema: options.inputSchema ?? {
              type: 'object',
              properties: { query: { type: 'string' } },
              required: ['query'],
              additionalProperties: false,
            },
            handler: {
              type: 'command',
              entry: options.entry ?? 'tool.mjs',
              permissions: options.handlerPermissions ?? ['network'],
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
  return { requested, port: { broker } }
}

const host: AgentModHostProfile = {
  hostId: 'desktop-test',
  velarosVersion: '1.0.0',
  agentApiVersion: '1.0.0',
  supportedAxes: ['tools', 'toolCategories'],
  allowedTrustLevels: ['local-dev'],
}

describe('external Mod Tool bindings', () => {
  it('command tool 物化为标准 VelaTool，并进入与编译期 Mod 相同的 Loader surface', async () => {
    const directory = await createPack(`
      let input = ''
      process.stdin.setEncoding('utf8')
      process.stdin.on('data', (chunk) => { input += chunk })
      process.stdin.on('end', () => {
        const payload = JSON.parse(input)
        process.stdout.write(JSON.stringify({
          received: payload.input,
          toolName: payload.context.toolName,
          inheritedPath: process.env.PATH ?? null,
        }))
      })
    `)
    const envelope = createEnvelope()
    const permissions = createPermissionPort()
    const reader = createDesktopAgentModPackReader([], async () => 'local-dev', permissions.port)
    const bindings = await reader.loadBindings?.({
      packDirectory: directory,
      manifest: envelope,
      descriptor: {
        id: 'test.external-tools',
        version: '1.0.0',
        enabled: true,
        provides: ['velaros.agent'],
        specifier: directory,
      },
    })
    assert.ok(bindings)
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
    const surface = createAgentModSurfaceSnapshot(loader.snapshot())
    const tool = surface.tools['external.probe:run']
    assert.ok(tool)
    assert.equal(tool.category, 'external-probe')
    assert.deepEqual(surface.toolCategories['external-probe'], {
      id: 'external-probe',
      label: 'External probe',
      description: '',
      toolOs: { domain: 'mod:test.external-tools', defaultState: 'loadable' },
    })
    assert.equal(tool.role, 'execute')
    assert.deepEqual(tool.permissions, ['fs:read', 'network'])
    assert.equal(tool.schema.safeParse({ query: 'hello' }).success, true)
    assert.equal(tool.schema.safeParse({ query: 42 }).success, false)

    const result = await tool.execute({ query: 'hello' }, {
      abortSignal: new AbortController().signal,
    } as never)
    assert.deepEqual(result, {
      received: { query: 'hello' },
      toolName: 'external.probe:run',
      inheritedPath: null,
    })
    assert.deepEqual(permissions.requested, ['agent:tools', 'process:exec', 'fs:read', 'network'])
  })

  it('工具权限取 declaration 与 handler 并集，module.permissions 是硬上界', async () => {
    const directory = await createPack('process.stdout.write("{}")')
    const envelope = createEnvelope({
      modulePermissions: ['agent:tools', 'process:exec', 'fs:read'],
      declarationPermissions: ['fs:read'],
      handlerPermissions: ['network'],
    })
    const permissions = createPermissionPort()

    await assert.rejects(
      loadExternalModToolBindings({
        packDirectory: directory,
        envelope,
        permissions: permissions.port,
      }),
      /network/u
    )
  })

  it('真实 .velarmod 扫描会展示并接受 tool command 的 canonical 权限', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-external-tool-archive-'))
    temporaryDirectories.push(directory)
    const archivePath = join(directory, 'probe.velarmod')
    const envelope = createEnvelope()
    const zip = new JSZip()
    zip.file('velaros.mod.json', `${JSON.stringify(envelope)}\n`)
    zip.file('tool.mjs', 'process.stdout.write("{}")')
    await writeFile(archivePath, await zip.generateAsync({ type: 'nodebuffer' }))

    const report = await new VelarModArchiveImporter().scan(archivePath)
    assert.equal(report.installable, true)
    assert.deepEqual(
      report.permissions.map((permission) => permission.id),
      ['agent:tools', 'process:exec', 'fs:read', 'network']
    )
    assert.equal(
      report.findings.some((finding) => finding.code === 'permissions.unknown'),
      false
    )
  })

  it('command tool 拒绝绝对/PATH entry 与不可编译的输入 schema', async () => {
    const directory = await createPack('process.stdout.write("{}")')
    const permissions = createPermissionPort()
    await assert.rejects(
      loadExternalModToolBindings({
        packDirectory: directory,
        envelope: createEnvelope({ entry: process.execPath }),
        permissions: permissions.port,
      }),
      /必须是包内相对路径/u
    )

    await assert.rejects(
      loadExternalModToolBindings({
        packDirectory: directory,
        envelope: createEnvelope({
          inputSchema: { type: 'object', properties: { value: { type: 'made-up' } } },
        }),
        permissions: permissions.port,
      }),
      /inputSchema 不能编译/u
    )
  })

  it('tool stdout 必须是有界的单个 JSON 值，不作为宿主对象执行', async () => {
    const directory = await createPack('process.stdout.write("not-json")')
    const permissions = createPermissionPort()
    const bindings = await loadExternalModToolBindings({
      packDirectory: directory,
      envelope: createEnvelope(),
      permissions: permissions.port,
    })
    const tool = bindings.tools?.['external.probe:run']
    assert.ok(tool)
    await assert.rejects(
      tool.execute({}, { abortSignal: new AbortController().signal } as never),
      /stdout 必须是单个 JSON 值/u
    )
  })
})
