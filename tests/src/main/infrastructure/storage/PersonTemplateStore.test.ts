// 通过实际目录复制、ZIP 解包和存储重开验证简历入口与封面。
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, test } from 'bun:test'
import JSZip from 'jszip'

import { GitHubPersonRepository } from '../../../../../src/main/infrastructure/storage/GitHubPersonRepository'
import { PersonTemplateStore } from '../../../../../src/main/infrastructure/storage/PersonTemplateStore'
import { createPersonTemplateStoreFixture } from '../../../../fixtures/personTemplate'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function tempDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'velaros-resume-'))
  roots.push(root)
  return root
}

test('本地简历保留 README 封面、入口优先级和独立仓库副本', async () => {
  const root = await tempDirectory()
  const library = join(root, 'library')
  const store = createPersonTemplateStoreFixture(library)
  const source = join(root, 'project')
  await mkdir(join(source, 'skills'), { recursive: true })
  await writeFile(join(source, 'skills', 'SKILL.md'), '# 对照任务文档')
  const files = [
    ['README.md', '# 封面\n\n项目简介。'],
    ['CLAUDE.md', '使用 Claude 入口。'],
    ['AGENTS.md', '优先使用 AGENTS 入口。'],
  ] as const
  for (const [file, text] of files) await writeFile(join(source, file), text)
  const imported = await store.import({ source: 'local', directory: source })
  expect(imported).toMatchObject({
    name: 'project',
    description: '项目简介。',
    origin: 'local',
    cover: files[0][1],
  })
  expect(imported.configuration.instructions).toContain(files[2][1])
  expect(imported.configuration.instructions).not.toContain(files[1][1])
  expect(imported.configuration.instructions).not.toContain(files[0][1])
  const snapshot = join(library, 'entries', imported.id, 'repository')
  expect(imported.configuration.instructions).toContain(JSON.stringify(snapshot))
  for (const [file, text] of files.slice().reverse()) {
    const next = await store.import({ source: 'local', directory: source })
    expect(next.configuration.instructions).toContain(text)
    await rm(join(source, file))
  }
  const withoutEntry = await store.import({ source: 'local', directory: source })
  expect(withoutEntry.cover).toBeUndefined()
  expect(withoutEntry.configuration.instructions).toContain('根据任务查阅仓库目录和相关文件')
  await rm(source, { recursive: true })
  expect(await readFile(join(snapshot, 'skills', 'SKILL.md'), 'utf8')).toBe('# 对照任务文档')
  const reopened = createPersonTemplateStoreFixture(library)
  expect(await reopened.get(imported.id)).toEqual(imported)
  const signal = new AbortController().signal
  const indexed = await store.skills(imported.id, signal)
  expect(indexed[0]?.summary).toContain('对照任务文档')
  expect((await reopened.skills(imported.id, signal)).map((item) => item.id)).toEqual(
    indexed.map((item) => item.id)
  )
})

test('GitHub 导入固定提交并读取仓库内的 AGENTS.md 链接目标', async () => {
  const root = await tempDirectory()
  const zip = new JSZip()
  zip.file('repo-commit/AGENTS.md', 'guides/ENTRY.md', { unixPermissions: 0o120777 })
  zip.file('repo-commit/guides/ENTRY.md', '从仓库内部入口开始。')
  zip.file('repo-commit/CLAUDE.md', '后备入口。')
  zip.file('repo-commit/README.md', '# GitHub 封面')
  zip.file('repo-commit/unrelated-link', '../../../../private.txt', { unixPermissions: 0o120777 })
  const archive = await zip.generateAsync({ type: 'arraybuffer', platform: 'UNIX' })
  const sha = '0123456789abcdef0123456789abcdef01234567'
  const requests: string[] = []
  const github = new GitHubPersonRepository(async (input) => {
    requests.push(String(input))
    if (requests.length === 1)
      return Response.json({
        name: 'skills',
        description: '来自 GitHub',
        default_branch: 'release/v1',
        topics: ['workflows'],
        private: false,
      })
    if (requests.length === 2) return Response.json({ sha })
    return new Response(archive)
  })
  const store = new PersonTemplateStore(root, github)
  const profile = await store.import({
    source: 'github',
    url: 'https://github.com/author/skills.git',
  })
  expect(requests).toEqual([
    'https://api.github.com/repos/author/skills',
    'https://api.github.com/repos/author/skills/commits/release%2Fv1',
    `https://codeload.github.com/author/skills/zip/${sha}`,
  ])
  expect(profile).toMatchObject({
    name: 'skills',
    description: '来自 GitHub',
    tags: ['workflows'],
    origin: 'github',
    cover: '# GitHub 封面',
  })
  expect(profile.configuration.instructions).toContain('从仓库内部入口开始。')
  expect(profile.configuration.instructions).not.toContain('后备入口。')
  const snapshot = join(root, 'entries', profile.id, 'repository')
  await expect(lstat(join(snapshot, 'AGENTS.md'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(lstat(join(snapshot, 'unrelated-link'))).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(
    store.import({ source: 'github', url: 'https://other.test/author/skills' })
  ).rejects.toMatchObject({ code: 'VALIDATION' })
  expect(requests).toHaveLength(3)
  expect(await readdir(root)).toEqual(['entries'])
  expect(await store.list()).toEqual([profile])
})
