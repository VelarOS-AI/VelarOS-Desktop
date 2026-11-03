// 用途：验证渲染侧门禁拒绝任何 Agent 运行时导入，并确认聊天协议入口打包后不带 Node 内建模块。
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, it } from 'node:test'

import { RendererAgentBoundaryCheck } from '../../../scripts/checks/rendererAgentBoundary.mjs'

const temporaryDirectories = []

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { force: true, recursive: true }))
  )
})

describe('RendererAgentBoundaryCheck', () => {
  it('accepts renderer code that uses the ipc chat protocol and bundles it for the browser', async () => {
    const repositoryRoot = await createFixture({
      rendererSource:
        "import { protocolValue } from '../packages/ipc/src/protocol/index.ts'\nvoid protocolValue\n",
    })

    const result = await new RendererAgentBoundaryCheck({
      repositoryRoot,
      sourceDirectories: ['renderer'],
    }).run()

    assert.equal(result.scannedFiles, 1)
    assert.ok(result.bundledInputs >= 1)
  })

  for (const specifier of ['@velaros-ai/velaros/agent', '@velaros-ai/velaros/agent/contracts']) {
    it(`rejects the Agent runtime entry ${specifier}`, async () => {
      const repositoryRoot = await createFixture({
        rendererSource: `import { runtimeValue } from '${specifier}'\nvoid runtimeValue\n`,
      })

      await assert.rejects(
        () =>
          new RendererAgentBoundaryCheck({
            repositoryRoot,
            sourceDirectories: ['renderer'],
          }).run(),
        /must not import the Agent runtime/u
      )
    })
  }

  it('rejects Node builtins reached through the chat protocol', async () => {
    const repositoryRoot = await createFixture({
      protocolSource:
        "import { createHash } from 'node:crypto'\nexport const protocolValue = createHash('sha256')\n",
      rendererSource: 'export {}\n',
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
  protocolSource = 'export const protocolValue = true\n',
  rendererSource,
}) {
  const repositoryRoot = await mkdtemp(join(tmpdir(), 'velaros-renderer-agent-boundary-'))
  temporaryDirectories.push(repositoryRoot)

  const protocolRoot = join(repositoryRoot, 'packages/ipc/src/protocol')
  await Promise.all([
    mkdir(protocolRoot, { recursive: true }),
    mkdir(join(repositoryRoot, 'renderer'), { recursive: true }),
  ])
  await Promise.all([
    writeFile(join(protocolRoot, 'index.ts'), protocolSource),
    writeFile(join(repositoryRoot, 'renderer/index.ts'), rendererSource),
  ])
  return repositoryRoot
}
