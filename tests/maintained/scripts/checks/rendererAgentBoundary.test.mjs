// 用途：验证 renderer Agent 门禁只接受 browser-safe 入口，并拒绝根运行时、run-context 与传递 Node 内建模块。
import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RendererAgentBoundaryCheck } from '../../../../scripts/checks/rendererAgentBoundary.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('RendererAgentBoundaryCheck', () => {
  it('accepts and bundles the explicit Agent client entries', async () => {
    const repositoryRoot = await createFixture({
      rendererSource:
        "import { chatValue } from '@velaros-ai/agent/chat'\n" +
        "import { streamValue } from '@velaros-ai/agent/chat-stream'\n" +
        "import { protocolValue } from '@velaros-ai/agent/protocol/execution'\n" +
        'void [chatValue, streamValue, protocolValue]\n',
    })

    const result = await new RendererAgentBoundaryCheck({
      repositoryRoot,
      sourceDirectories: ['renderer'],
    }).run()

    assert.equal(result.scannedFiles, 1)
    assert.ok(result.bundledInputs >= 4)
  })

  for (const specifier of ['@velaros-ai/agent', '@velaros-ai/agent/run-context']) {
    it(`rejects the Node runtime entry ${specifier}`, async () => {
      const repositoryRoot = await createFixture({
        rendererSource: `import { runtimeValue } from '${specifier}'\nvoid runtimeValue\n`,
      })

      await assert.rejects(
        () =>
          new RendererAgentBoundaryCheck({
            repositoryRoot,
            sourceDirectories: ['renderer'],
          }).run(),
        /must use @velaros-ai\/agent\/chat/u
      )
    })
  }

  it('rejects Node builtins re-exported through the Agent chat entry', async () => {
    const repositoryRoot = await createFixture({
      chatSource:
        "import { createHash } from 'node:crypto'\nexport const chatValue = createHash('sha256')\n",
      rendererSource: "import { chatValue } from '@velaros-ai/agent/chat'\nvoid chatValue\n",
    })

    await assert.rejects(
      () =>
        new RendererAgentBoundaryCheck({
          repositoryRoot,
          sourceDirectories: ['renderer'],
        }).run(),
      /browser bundle pulled a Node-only dependency/u
    )
  })
})

async function createFixture({
  chatSource = 'export const chatValue = true\n',
  rendererSource,
}) {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-renderer-agent-boundary-'))
  temporaryDirectories.push(repositoryRoot)

  const packageRoot = join(repositoryRoot, 'node_modules/@velaros-ai/agent')
  await Promise.all([
    mkdir(packageRoot, { recursive: true }),
    mkdir(join(repositoryRoot, 'renderer'), { recursive: true }),
  ])
  await Promise.all([
    writeFile(
      join(packageRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: '@velaros-ai/agent',
          type: 'module',
          exports: {
            '.': './index.js',
            './chat': './chat.js',
            './chat-stream': './chat-stream.js',
            './protocol': './protocol.js',
            './protocol/execution': './protocol-execution.js',
            './run-context': './run-context.js',
          },
        },
        null,
        2
      )}\n`
    ),
    writeFile(join(packageRoot, 'index.js'), 'export const runtimeValue = true\n'),
    writeFile(join(packageRoot, 'chat.js'), chatSource),
    writeFile(join(packageRoot, 'chat-stream.js'), 'export const streamValue = true\n'),
    writeFile(join(packageRoot, 'protocol.js'), 'export const protocolValue = true\n'),
    writeFile(join(packageRoot, 'protocol-execution.js'), 'export const protocolValue = true\n'),
    writeFile(join(packageRoot, 'run-context.js'), 'export const runtimeValue = true\n'),
    writeFile(join(repositoryRoot, 'renderer/index.ts'), rendererSource),
  ])
  return repositoryRoot
}
