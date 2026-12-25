import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

import { afterEach, expect, test } from 'bun:test'
import { Header } from 'tar'

import { PluginStore } from '../../../../../src/main/infrastructure/storage/PluginStore'

interface ArchiveEntry {
  path: string
  content: string
}

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

/** 直接写合法 tar 条目，避免测试来源文件系统先合并大小写或 Unicode 别名。 */
function archiveBytes(entries: readonly ArchiveEntry[]): Buffer {
  const blocks: Buffer[] = []
  for (const entry of entries) {
    const content = Buffer.from(entry.content)
    const header = Buffer.alloc(512)
    new Header({ path: entry.path, type: 'File', size: content.length, mode: 0o600 }).encode(header)
    blocks.push(header, content, Buffer.alloc((512 - (content.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-plugin-store-'))
  roots.push(root)
  const catalog = resolve('resources/plugins')
  const store = new PluginStore(root, catalog)
  const manifest = store.catalog().find((item) => item.id === 'markitdown')!
  const entries: ArchiveEntry[] = [{ path: 'plugin.json', content: JSON.stringify(manifest) }]
  for (const skill of manifest.skills)
    for (const name of ['package.json', 'SKILL.md']) {
      const path = `${skill}/${name}`
      entries.push({ path, content: await readFile(join(catalog, manifest.id, path), 'utf8') })
    }
  return {
    root,
    store,
    prepare: (additional: readonly ArchiveEntry[]) => {
      const bytes = archiveBytes([...entries, ...additional])
      return store.prepare(
        manifest,
        new Response(new Uint8Array(bytes)),
        { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') },
        new AbortController().signal
      )
    },
  }
}

test('官方目录独立展示双语用途，不改写归档的 Skill 说明或版本', async () => {
  const { store } = await fixture()
  const catalog = store.catalog()
  expect(catalog.map((item) => item.id)).toEqual(['browser', 'computeruse', 'markitdown', 'office'])
  for (const entry of catalog) {
    const original = store.manifest(resolve('resources/plugins', entry.id))
    expect(entry.description.trim()).toBeTruthy()
    expect(entry.translations?.['en-US']?.description.trim()).toBeTruthy()
    expect(original).toEqual({
      ...entry,
      description: original.description,
      translations: original.translations,
    })
  }
})

test('合法分发归档保留原始大小写与 Unicode 路径', async () => {
  const f = await fixture()
  const entries = [
    { path: 'ReadMe.md', content: 'Original case' },
    { path: 'cafe\u0301.txt', content: 'Original Unicode' },
  ]
  const prepared = await f.prepare(entries)
  try {
    const names = await readdir(prepared.directory)
    for (const entry of entries) {
      expect(names).toContain(entry.path)
      expect(await readFile(join(prepared.directory, entry.path), 'utf8')).toBe(entry.content)
    }
    expect(await readdir(join(f.root, 'staging'))).toEqual([])
  } finally {
    await f.store.discard(prepared.generation)
  }
})

for (const [kind, paths] of [
  ['大小写', ['Readme.md', 'README.md']],
  ['Unicode 正规化', ['caf\u00e9.txt', 'cafe\u0301.txt']],
] as const)
  test(`分发归档在解包前拒绝${kind}别名，失败清空暂存且不发布目录`, async () => {
    const f = await fixture()
    await expect(
      f.prepare(paths.map((path, index) => ({ path, content: `entry ${index}` })))
    ).rejects.toThrow('unsafe')
    expect(await readdir(join(f.root, 'staging'))).toEqual([])
    expect(await readdir(f.root)).not.toContain('packages')
  })

test('发行包在解包前拒绝 Windows 设备名和尾点目录，保留带单词前缀的普通文件', async () => {
  const f = await fixture()
  for (const path of ['docs/aux.md', 'docs./guide.md', 'docs/LPT².txt']) {
    await expect(f.prepare([{ path, content: 'fixture' }])).rejects.toThrow('unsafe')
  }
  const prepared = await f.prepare([{ path: 'docs/auxiliary.md', content: 'notes' }])
  expect(await readFile(join(prepared.directory, 'docs', 'auxiliary.md'), 'utf8')).toBe('notes')
  await f.store.discard(prepared.generation)
})
