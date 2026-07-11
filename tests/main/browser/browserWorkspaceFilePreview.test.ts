import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, test } from 'bun:test'

import { writeBrowserWorkspaceFile } from '../../../packages/browser-tools/src/Artifacts'
import { SystemBrowserService } from '../../../src/main/system/service/SystemBrowserService'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function createService() {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-preview-'))
  temporaryRoots.push(workspaceRoot)

  const service = new SystemBrowserService(
    {} as never,
    {
      getBrowserSiteContext: (sessionId: string) =>
        sessionId === 'browser-session'
          ? {
              url: 'https://example.com/path',
              workspaceRoot,
            }
          : null,
    } as never,
    {} as never
  )

  return { service, workspaceRoot }
}

describe('browser workspace file preview', () => {
  test('returns absolute and relative paths when browser_files writes a document', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-browser-write-result-'))
    temporaryRoots.push(workspaceRoot)
    const absolutePath = join(workspaceRoot, 'notes', 'proposal.md')

    const result = await writeBrowserWorkspaceFile(
      {
        path: 'notes/proposal.md',
        content: '# Proposal',
      },
      {
        abortSignal: new AbortController().signal,
        browser: {
          isActive: () => true,
          getContext: () => ({
            url: 'https://example.com/path',
            workspaceRoot,
          }),
          writeFile: async () => ({
            path: absolutePath,
            bytes: 10,
            created: true,
            changed: true,
          }),
        },
      } as never
    )

    expect(result.path).toBe(absolutePath)
    expect(result.relativePath).toBe('notes/proposal.md')
  })

  test('reads browser_files absolute and relative paths with a hard bound', async () => {
    const { service, workspaceRoot } = await createService()
    const proposalPath = join(workspaceRoot, 'notes', 'proposal.md')
    await mkdir(join(workspaceRoot, 'notes'), { recursive: true })
    await writeFile(proposalPath, `# Proposal\n${'detail'.repeat(20)}`, 'utf8')

    const absolutePreview = await service.readBrowserWorkspaceFile(
      'browser-session',
      proposalPath,
      16
    )
    const relativePreview = await service.readBrowserWorkspaceFile(
      'browser-session',
      'notes/proposal.md',
      16
    )

    expect(absolutePreview.content).toBe(relativePreview.content)
    expect(absolutePreview.returnedChars).toBe(16)
    expect(absolutePreview.truncated).toBe(true)
  })

  test('rejects absolute paths outside the active site workspace', async () => {
    const { service } = await createService()

    await expect(
      service.readBrowserWorkspaceFile('browser-session', join(tmpdir(), 'outside.md'))
    ).rejects.toThrow('只能预览当前网站浏览器工作区内的文件')
  })
})
