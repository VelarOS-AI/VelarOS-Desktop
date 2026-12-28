// 用途：由同一份官方目录清单装配订阅归档和离线安装资源。
import assert from 'node:assert/strict'
import { cp, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { builtinSkillDirectories } from '@velaros-ai/capabilities/skills'

import {
  assertBilingualFeature,
  FeatureCategories,
} from '../../packages/ipc/src/vendor/feature-contract/manifest-v2.mjs'
import builtinSkills from '../../resources/skills/builtin-directories.json' with { type: 'json' }

export { builtinSkills }
export const pluginIds = ['browser', 'computeruse', 'markitdown', 'office']
// MarkItDown 的独立解释器只随按需安装的插件交付。
export const proPluginIds = pluginIds.filter((id) => id !== 'markitdown')
export const nativeTarget = `${process.platform}-${process.arch}`

export function assertOfficialFeature(manifest) {
  assertBilingualFeature(manifest)
  assert(
    FeatureCategories.includes(manifest.category),
    `Invalid or missing category for ${manifest.id}`
  )
}

export function pluginRuntimePath(id, target = nativeTarget) {
  return `resources/${id}/${id}-${target}`
}

export async function officialPlugin(repository, id) {
  assert(pluginIds.includes(id), `未知官方插件：${id}`)
  const directory = join(repository, 'resources/plugins', id)
  const manifest = JSON.parse(await readFile(join(directory, 'plugin.json'), 'utf8'))
  assertOfficialFeature(manifest)
  assert.equal(manifest.id, id)
  assert.equal(manifest.runtime, id)
  assert.deepEqual(manifest.skills, [`skills/${id}`])
  let skill = join(repository, 'resources/skills', id)
  if (id === 'markitdown') skill = join(directory, manifest.skills[0])
  if (id === 'browser') skill = builtinSkillDirectories().find((path) => basename(path) === id)
  assert(skill, `官方 Skill 缺失：${id}`)
  const pkg = JSON.parse(await readFile(join(skill, 'package.json'), 'utf8'))
  assert.equal(pkg.name, `@velaros-ai/skill-${id}`)
  assert.equal(manifest.version, pkg.version, `官方 Skill 版本不一致：${id}`)
  assert.equal(manifest.description, pkg.description, `官方 Skill 说明不一致：${id}`)
  return { manifest, skill }
}

export async function writePluginMetadata(directory, manifest) {
  await mkdir(directory, { recursive: true })
  await writeFile(join(directory, 'plugin.json'), `${JSON.stringify(manifest, null, 2)}\n`)
}

export async function preparePluginSource(directory, { manifest, skill }) {
  await writePluginMetadata(directory, manifest)
  await cp(skill, join(directory, manifest.skills[0]), { recursive: true, dereference: true })
}

/** 内置与归档 Skill 共用源目录核验，JSON 排版不改变已登记的内容。 */
export async function assertPackagedSkill(content, skill, source) {
  const packaged = join(content, skill)
  const names = (await readdir(source, { recursive: true })).sort()
  assert((await stat(join(source, 'SKILL.md'))).isFile(), `官方 Skill 缺少说明：${skill}`)
  assert.deepEqual(
    (await readdir(packaged, { recursive: true })).sort(),
    names,
    `打包 Skill 文件清单与来源不一致：${skill}`
  )
  for (const name of names) {
    const original = join(source, name)
    if ((await stat(original)).isDirectory()) continue
    const [actual, expected] = await Promise.all([
      readFile(join(packaged, name)),
      readFile(original),
    ])
    const message = `打包 Skill 文件与来源不一致：${skill}/${name}`
    if (name === 'package.json' || name === 'feature.json')
      assert.deepEqual(
        JSON.parse(actual.toString('utf8')),
        JSON.parse(expected.toString('utf8')),
        message
      )
    else assert(actual.equals(expected), message)
  }
}
