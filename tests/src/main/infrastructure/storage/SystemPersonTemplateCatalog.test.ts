import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, expect, test } from 'bun:test'

import { builtinSkillDirectories } from '@velaros-ai/capabilities/skills'

import { createSessionAccess } from '../../../../../src/main/application/runtime/SessionAccess'
import { PeopleService } from '../../../../../src/main/application/services/PeopleService'
import { PeopleStore } from '../../../../../src/main/infrastructure/storage/PeopleStore'
import { SystemPersonTemplateCatalog } from '../../../../../src/main/infrastructure/storage/SystemPersonTemplateCatalog'

const ResourceDirectory = fileURLToPath(new URL('../../../../../resources/people', import.meta.url))
const roots: string[] = []

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-markdown-people-'))
  roots.push(directory)
  const path = join(directory, 'profile.md')
  const source = await readFile(join(ResourceDirectory, '01-project-coordinator.md'), 'utf8')
  await writeFile(path, source)
  return { directory, path, source, catalog: new SystemPersonTemplateCatalog(directory) }
}

test('发布目录提供只读简历，技能正文不带内部注释或配置头', async () => {
  const templates = await new SystemPersonTemplateCatalog(ResourceDirectory).list()
  expect(templates.length).toBeGreaterThan(0)
  expect(Object.isFrozen(templates)).toBe(true)
  for (const template of templates) {
    expect(template.configuration.instructions).toStartWith('## 工作方式')
    expect(template.configuration.instructions).not.toContain('<!--')
    expect(template.configuration.instructions).not.toContain('capabilities:')
    expect(Object.isFrozen(template.configuration.capabilities)).toBe(true)
    expect(template.tags).toHaveLength(3)
    expect(Object.isFrozen(template.configuration)).toBe(true)
    expect(template.origin).toBe('system')
  }
})

test('简历默认引用实际发布的能力，按专业配置并允许不预载任何能力', async () => {
  const templates = await new SystemPersonTemplateCatalog(ResourceDirectory).list()
  const localSkills = ['project', 'visualization'].map((name) =>
    fileURLToPath(new URL(`../../../../../resources/skills/${name}`, import.meta.url))
  )
  const definitions = await Promise.all(
    [...builtinSkillDirectories(), ...localSkills].map(
      async (directory) =>
        JSON.parse(await readFile(join(directory, 'feature.json'), 'utf8')) as { id: string }
    )
  )
  const available = new Set(definitions.map(({ id }) => id))
  for (const template of templates)
    for (const id of template.configuration.capabilities) expect(available.has(id)).toBe(true)
  expect(templates.find(({ name }) => name === '前端开发')?.configuration.capabilities).toEqual([
    '@velaros-ai/skill-project',
    '@velaros-ai/skill-browser',
  ])
  expect(templates.some((template) => template.configuration.capabilities.length === 0)).toBe(true)
})

test('更新 Markdown 后新招募读取新正文，已有成员的入库快照保持不变', async () => {
  const f = await fixture()
  const access = createSessionAccess()
  access.setAuthenticated(true)
  const service = new PeopleService({
    templates: f.catalog,
    store: new PeopleStore(join(f.directory, 'accounts')),
    account: () => 'markdown-catalog-test',
    access,
  })
  const original = (await service.catalog()).templates[0]
  const first = await service.create({ templateId: original.id, name: '原成员' })
  await writeFile(
    f.path,
    `${f.source.replace(/^version: \d+/mu, `version: ${original.version + 1}`)}\n新增的交付规范。\n`
  )
  const second = await service.create({ templateId: original.id, name: '新成员' })
  expect(second.templateVersion).toBe(original.version + 1)
  expect(second.configuration.instructions).toContain('新增的交付规范。')
  expect((await service.get(first.id)).configuration).toEqual(original.configuration)
  expect(first.templateVersion).toBe(original.version)
  expect(second.id).not.toBe(first.id)
})

test('无效目录、重复标识和不合法的 Markdown 明确失败，不返回替代简历', async () => {
  const f = await fixture()
  const invalid = { code: 'STORAGE_READ_FAILED' }
  await writeFile(join(f.directory, 'duplicate.md'), f.source)
  await expect(f.catalog.list()).rejects.toMatchObject(invalid)
  await rm(join(f.directory, 'duplicate.md'))
  for (const source of [
    '没有配置头的正文',
    f.source.replace(/^version: \d+/mu, 'version: 0'),
    f.source.replace(/^capabilities:.*$/mu, 'capabilities: [42]'),
    f.source.replace(/(\r?\n---\r?\n)[\s\S]*$/u, '$1'),
  ]) {
    await writeFile(f.path, source)
    await expect(f.catalog.list()).rejects.toMatchObject(invalid)
  }
  await rm(f.path)
  await expect(f.catalog.list()).rejects.toMatchObject(invalid)
  await expect(
    new SystemPersonTemplateCatalog(join(f.directory, 'missing')).list()
  ).rejects.toMatchObject(invalid)
})
