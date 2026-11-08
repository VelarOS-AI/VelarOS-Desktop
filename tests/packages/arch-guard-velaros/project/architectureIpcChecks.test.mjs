import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'

test('IPC 门接受单一窄桥合同，并拒绝合同或 renderer 接线缺失', async () => {
  const repository = resolve(import.meta.dirname, '../../../..')
  const root = await mkdtemp(join(tmpdir(), 'velaros-ipc-bindings-'))
  const previous = process.env.ARCH_GUARD_ROOT
  const files = [
    'packages/ipc/src/channels.ts',
    'packages/ipc/src/contracts.ts',
    'packages/ipc/src/rendererIpcContract.ts',
    'src/main/adapters/ipc/IpcEndpoint.ts',
    'src/main/adapters/ipc/IpcTransport.ts',
    'src/preload/index.ts',
    'src/preload/index.d.ts',
    'src/preload/IpcBridge.ts',
    'src/renderer/src/ipc.ts',
  ]
  try {
    await writeFile(join(root, 'tsconfig.json'), '{"compilerOptions":{}}')
    for (const path of files) {
      await mkdir(dirname(join(root, path)), { recursive: true })
      await writeFile(join(root, path), await readFile(join(repository, path)))
    }
    const channels = await readFile(join(root, files[0]), 'utf8')
    const names = [...channels.matchAll(/\b(\w+)\s*=\s*'[^']+'/gu)].map((match) => match[1])
    await writeFile(
      join(root, 'src/main/producers.ts'),
      names.map((name) => `IpcChannel.${name}`).join('\n')
    )
    process.env.ARCH_GUARD_ROOT = root
    const { checkIpcStrongBindings } =
      await import('../../../../packages/arch-guard-velaros/src/project/architectureIpcChecks.mjs')
    const check = () => {
      const messages = []
      checkIpcStrongBindings(
        { sourceFiles: [] },
        { section: () => ({ add: (message) => messages.push(message) }) }
      )
      return messages
    }
    assert.deepEqual(check(), [], '直接消费窄桥不依赖 toolkit 实例或重复映射')

    const contractFile = join(root, 'packages/ipc/src/rendererIpcContract.ts')
    const contract = await readFile(contractFile, 'utf8')
    await writeFile(
      contractFile,
      contract.replace('export interface RendererIpcBridge', 'interface MissingBridge')
    )
    assert.match(check().join('\n'), /canonical RendererIpcApi and payload-only RendererIpcBridge/u)
    await writeFile(contractFile, contract)

    const rendererFile = join(root, 'src/renderer/src/ipc.ts')
    const renderer = await readFile(rendererFile, 'utf8')
    await writeFile(
      rendererFile,
      renderer.replace('window.electron.ipcRenderer.on(', 'otherBridge.on(')
    )
    assert.match(
      check().join('\n'),
      /bind RendererIpcApi directly to the shared narrow preload bridge/u
    )
  } finally {
    if (previous === undefined) delete process.env.ARCH_GUARD_ROOT
    else process.env.ARCH_GUARD_ROOT = previous
    await rm(root, { force: true, recursive: true })
  }
})
