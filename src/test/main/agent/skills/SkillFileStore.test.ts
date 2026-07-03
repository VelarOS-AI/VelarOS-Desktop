/**
 * @test-meta
 * title: 文件式技能仓库
 * summary: 主进程 · 技能：frontmatter 解析、目录扫描、CRUD、版本指纹与旧配置迁移。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { FileSkillProvider } from '../../../../main/agent/skills/FileSkillProvider'
import { parseFrontmatter, SkillFileStore } from '../../../../main/agent/skills/SkillFileStore'

async function withStore<T>(fn: (store: SkillFileStore, dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'velar-skills-'))
  try {
    return await fn(new SkillFileStore({ skillsDir: () => dir }), dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const sampleSkill = `---
name: 前端实现规范
description: 写前端代码时遵循的约定
version: 1.0.0
---

# 规范

- 用函数组件
`

test('parseFrontmatter extracts scalar metadata and body', () => {
  const { data, body } = parseFrontmatter(sampleSkill)
  assert.equal(data.name, '前端实现规范')
  assert.equal(data.description, '写前端代码时遵循的约定')
  assert.equal(data.version, '1.0.0')
  assert.match(body, /# 规范/u)
})

test('parseFrontmatter tolerates missing frontmatter', () => {
  const { data, body } = parseFrontmatter('# 就是正文\n')
  assert.deepEqual(data, {})
  assert.match(body, /就是正文/u)
})

test('SkillFileStore lists manually dropped files and honors CRUD', async () => {
  await withStore(async (store, dir) => {
    assert.deepEqual(store.list(), [])

    // 手动放文件 = 已安装（Claude Code 语义）
    await writeFile(join(dir, 'manual.md'), sampleSkill)
    const listed = store.list()
    assert.equal(listed.length, 1)
    assert.equal(listed[0]?.id, 'manual')
    assert.equal(listed[0]?.name, '前端实现规范')
    assert.equal(listed[0]?.version, '1.0.0')

    const saved = store.saveContent(
      `---\nname: Another Skill\ndescription: demo\n---\n\ncontent body\n`
    )
    assert.equal(saved.id, 'another-skill')
    assert.equal(store.list().length, 2)
    assert.match(store.readRaw('another-skill'), /name: Another Skill/u)

    store.remove('manual')
    assert.equal(store.list().length, 1)
    assert.equal(store.get('manual'), null)
  })
})

test('SkillFileStore rejects content without name or body', async () => {
  await withStore(async (store) => {
    assert.throws(() => store.saveContent('---\ndescription: x\n---\n\nbody\n'))
    assert.throws(() => store.saveContent('---\nname: x\n---\n\n   \n'))
  })
})

test('SkillFileStore imports only md files', async () => {
  await withStore(async (store, dir) => {
    const markdownPath = join(dir, 'local.md')
    const textPath = join(dir, 'local.txt')
    await writeFile(markdownPath, sampleSkill)
    await writeFile(textPath, sampleSkill)

    assert.equal(store.importFile(markdownPath).name, '前端实现规范')
    assert.throws(() => store.importFile(textPath), /skill-import-md-only/u)
  })
})

test('SkillFileStore version fingerprint changes with content mutations', async () => {
  await withStore(async (store) => {
    const initial = store.version()
    store.saveContent(`---\nname: V Skill\n---\n\nbody\n`)
    const afterSave = store.version()
    assert.notEqual(afterSave, initial)

    store.remove('v-skill')
    assert.notEqual(store.version(), afterSave)
  })
})

test('SkillFileStore migrates legacy entries once and skips conflicts', async () => {
  await withStore(async (store) => {
    store.saveContent(`---\nname: existing\n---\n\nkeep me\n`)

    const migrated = store.migrateLegacyEntries([
      { label: 'My Legacy Skill', description: 'old desc', markdown: '# legacy content' },
      { label: 'existing', description: 'conflict', markdown: '# would overwrite' },
      { label: '', markdown: 'no label' },
    ])

    assert.equal(migrated, 1)
    const byId = new Map(store.list().map((record) => [record.id, record]))
    assert.equal(byId.get('my-legacy-skill')?.description, 'old desc')
    assert.match(byId.get('existing')?.markdown ?? '', /keep me/u)

    // marker 防重复：第二次不再迁移
    assert.equal(store.migrateLegacyEntries([{ label: 'Again', markdown: 'x' }]), 0)
  })
})

test('FileSkillProvider exposes store records to all roles', async () => {
  await withStore(async (store) => {
    store.saveContent(sampleSkill)
    const provider = new FileSkillProvider(store)

    const skills = provider.listSkills()
    assert.equal(skills.length, 1)
    assert.equal(skills[0]?.id, '前端实现规范')
    assert.equal(skills[0]?.label, '前端实现规范')
    assert.ok(skills[0]?.roleIds.includes('chat'))
    assert.ok(skills[0]?.roleIds.includes('solo-agent'))
    assert.equal(provider.getVersion(), store.version())
  })
})
