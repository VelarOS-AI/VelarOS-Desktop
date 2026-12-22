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

test('GitHub 技能仓库按提交和目录复用，保留多级 Codex 技能与资源，隔离其他目录', async () => {
  const root = await tempDirectory()
  const zip = new JSZip()
  const folder = 'skills/.curated/review'
  const skill = (name: string) =>
    '---\nname: ' + name + '\ndescription: 核对提交前的变动\n---\n只按需读取正文'
  zip.file('repo/README.md', '# 项目\n\n不要把安装命令当作工作要求。')
  zip.file('repo/' + folder + '/SKILL.md', skill('review'))
  zip.file('repo/' + folder + '/references/check.md', '核对证据')
  zip.file('repo/' + folder + '/scripts/test/sample/SKILL.md', skill('fixture'))
  zip.file('repo/.agents/skills/notes/SKILL.md', skill('notes'))
  zip.file('repo/other/group/design/SKILL.md', skill('design'))
  const archive = await zip.generateAsync({ type: 'arraybuffer' })
  const requests: string[] = []
  let commit = 'a'.repeat(40)
  const github = new GitHubPersonRepository(async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('codeload.github.com')) return new Response(archive)
    if (url.includes('/commits/')) return Response.json({ sha: commit })
    if (url.includes('/contents/')) return new Response('# 简历\n\n独立文件。')
    return Response.json({
      name: 'skills',
      description: '技能合集',
      default_branch: 'main',
      private: false,
    })
  })
  const store = new PersonTemplateStore(root, github)
  const read = (url: string) => store.import({ source: 'github', url })
  const profile = await read('owner/skills')
  if (profile.origin !== 'github') throw new Error('预期 GitHub 简历')
  expect(profile.githubSource?.commit).toBe(commit)
  expect(profile.cover).toContain('安装命令')
  expect(profile.configuration.instructions).not.toContain('安装命令')
  expect(profile.configuration.instructions).not.toContain('只按需读取正文')
  expect(profile.skillSummaries).toHaveLength(3)
  await expect(read('https://github.com/owner/skills/blob/main/SKILL.md')).rejects.toMatchObject({
    code: 'VALIDATION',
  })
  const signal = new AbortController().signal
  const indexed = await new PersonTemplateStore(root, github).skills(profile.id, signal)
  expect(indexed.map((d) => d.name).sort()).toEqual(['design', 'notes', 'review'])
  const fileUrl = 'https://github.com/owner/skills/blob/main/' + folder + '/SKILL.md?plain=1#L2'
  const raw =
    'https://raw.githubusercontent.com/owner/skills/refs/heads/main/' + folder + '/SKILL.md'
  const [selected, duplicate] = await Promise.all([read(fileUrl), read(raw)])
  expect(selected.id).toBe(duplicate.id)
  expect(selected.name).toBe('review')
  expect((await read('https://github.com/owner/skills/tree/main/' + folder)).id).toBe(selected.id)
  expect(requests.filter((url) => url.includes('codeload'))).toHaveLength(2)
  const chosen = await store.skills(selected.id, signal)
  expect(chosen.map((d) => d.path)).toEqual(['SKILL.md'])
  expect(await readFile(join(chosen[0]!.root, 'references/check.md'), 'utf8')).toBe('核对证据')
  expect(await readdir(chosen[0]!.root)).not.toContain('.agents')
  commit = 'b'.repeat(40)
  expect((await read(fileUrl)).id).not.toBe(selected.id)
  expect(await store.get(selected.id)).toEqual(selected)
  const single = await read('https://github.com/owner/skills/blob/main/agents/author.md')
  expect(single.configuration.instructions).toContain('独立文件。')
  expect(requests.at(-1)).toBe(
    'https://api.github.com/repos/owner/skills/contents/agents/author.md?ref=' + commit
  )
  await expect(read('https://github.com/owner/skills/tree/main/not-present')).rejects.toBeDefined()
  const count = requests.length
  for (const unsafe of [
    'https://github.com.evil.test/owner/repo',
    'https://bad@github.com/owner/repo',
    'https://github.com/owner/repo/tree/main/%2Fetc',
    'https://github.com/owner/repo/blob/main/setup.sh',
    'https://github.com/owner/repo/tree/main/%xx',
    'https://github.com/owner/repo/tree/main/../files',
  ]) {
    await expect(read(unsafe)).rejects.toMatchObject({ code: 'VALIDATION' })
  }
  expect(requests).toHaveLength(count)
  expect(await readdir(root)).toEqual(['entries'])
})

test('GitHub 只取仓库所有者的缩略图，首次失败后同版本导入可补齐，重开离线可用', async () => {
  const root = await tempDirectory()
  const requests: string[] = []
  let avatar = 'https://other.test/u/123'
  let failed = true
  const github = new GitHubPersonRepository(async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('/commits/'))
      return Response.json({
        sha: 'a'.repeat(40),
        author: { avatar_url: 'https://avatars.githubusercontent.com/u/999' },
      })
    if (url.includes('/contents/')) return new Response('# 公开简历')
    if (url.startsWith('https://avatars.githubusercontent.com/')) {
      if (failed) return new Response('temporarily unavailable', { status: 503 })
      return new Response(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
          'base64'
        ),
        { headers: { 'Content-Type': 'image/png' } }
      )
    }
    return Response.json({
      name: 'skills',
      description: null,
      owner: { avatar_url: avatar },
      private: false,
      default_branch: 'main',
    })
  })
  const store = new PersonTemplateStore(root, github)
  const request = {
    source: 'github',
    url: 'https://github.com/owner/skills/blob/main/intro.md',
  } as const
  const first = await store.import(request)
  expect(first.portrait).toBeUndefined()
  expect(requests.some((url) => url.includes('other.test'))).toBe(false)
  avatar = 'https://avatars.githubusercontent.com/u/123?v=4'
  expect((await store.import(request)).portrait).toBeUndefined()
  failed = false
  const result = await store.import(request)
  expect(result.id).toBe(first.id)
  expect(result.portrait).toMatch(/^data:image\/png;base64,iVBOR/)
  expect(await createPersonTemplateStoreFixture(root).get(first.id)).toEqual(result)
  expect((await store.import(request)).portrait).toBe(result.portrait)
  expect(requests.filter((url) => url.includes('avatars.'))).toEqual([
    avatar + '&s=128',
    avatar + '&s=128',
  ])
  expect(requests.filter((url) => url.includes('/contents/'))).toHaveLength(1)
})
