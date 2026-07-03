/**
 * @test-meta
 * title: 文件式自定义子智能体仓库
 * summary: 主进程 · 自定义 agent：frontmatter 解析、base/tools 覆盖、防滥用闸门（description 必填、内置同名拒绝）。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { CustomAgentFileStore } from '../../../../main/agent/custom-agents/CustomAgentFileStore'

async function withStore<T>(
  fn: (store: CustomAgentFileStore, dir: string) => Promise<T>
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'velar-agents-'))
  try {
    return await fn(new CustomAgentFileStore({ agentsDir: () => dir }), dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const sampleAgent = `---
name: API Doc Writer
description: 只在需要根据代码生成/更新 API 文档时派发
base: explore
tools: workspace-inspect, web
model: deepseek/deepseek-v3.2
readonly: true
---

你是 API 文档写手：读代码、抽签名、按 openapi 风格输出文档草稿。
`

test('CustomAgentFileStore parses frontmatter overrides and manual files', async () => {
  await withStore(async (store, dir) => {
    assert.deepEqual(store.list(), [])

    // 手动放文件 = 已安装（与 skills 同语义）
    await writeFile(join(dir, 'api-doc-writer.md'), sampleAgent)
    const listed = store.list()
    assert.equal(listed.length, 1)
    const record = listed[0]!
    assert.equal(record.id, 'api-doc-writer')
    assert.equal(record.name, 'API Doc Writer')
    assert.equal(record.base, 'explore')
    assert.deepEqual(record.toolCategories, ['workspace-inspect', 'web'])
    assert.equal(record.model, 'deepseek/deepseek-v3.2')
    assert.equal(record.readonly, true)
    assert.match(record.promptMarkdown, /API 文档写手/u)

    const descriptors = store.listDescriptors()
    assert.equal(descriptors[0]?.base, 'explore')
    assert.match(descriptors[0]?.description ?? '', /API 文档/u)
  })
})

test('CustomAgentFileStore defaults base to general and ignores unknown tools', async () => {
  await withStore(async (store) => {
    const saved = store.saveContent(
      `---\nname: Notes Helper\ndescription: 整理会议纪要\nbase: \ntools: nonsense, web\n---\n\nprompt body\n`
    )
    assert.equal(saved.base, 'general')
    assert.deepEqual(saved.toolCategories, ['web'])
    assert.equal(saved.readonly, null)
    assert.equal(saved.model, null)
  })
})

test('CustomAgentFileStore enforces anti-abuse gates', async () => {
  await withStore(async (store, dir) => {
    // description 缺失：保存被拒（它是派发判据）
    assert.throws(() => store.saveContent('---\nname: X\n---\n\nbody\n'))
    // 正文为空：保存被拒
    assert.throws(() => store.saveContent('---\nname: X\ndescription: d\n---\n\n  \n'))
    // 非法 base：保存被拒
    assert.throws(() =>
      store.saveContent('---\nname: X\ndescription: d\nbase: not-a-type\n---\n\nbody\n')
    )
    // id 与内置类型同名：保存被拒
    assert.throws(() => store.saveContent('---\nname: explore\ndescription: d\n---\n\nbody\n'))

    // 手动放置的内置同名文件被忽略而非报错
    await writeFile(join(dir, 'edit.md'), sampleAgent)
    assert.deepEqual(store.list(), [])

    // 手动放置的缺 description 文件视为未安装
    await writeFile(join(dir, 'no-desc.md'), '---\nname: X\n---\n\nbody\n')
    assert.deepEqual(store.list(), [])
  })
})

test('CustomAgentFileStore version fingerprint changes on writes', async () => {
  await withStore(async (store) => {
    const before = store.version()
    store.saveContent('---\nname: Alpha\ndescription: d\n---\n\nbody\n')
    const after = store.version()
    assert.notEqual(before, after)

    store.remove('alpha')
    assert.notEqual(store.version(), after)
  })
})
