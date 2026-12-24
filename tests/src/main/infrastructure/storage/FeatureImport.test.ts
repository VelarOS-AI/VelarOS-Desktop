import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, test } from 'bun:test'
import JSZip from 'jszip'

import { FeatureImport } from '../../../../../src/main/infrastructure/storage/FeatureImport'

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-feature-import-'))
  roots.push(root)
  const source = join(root, 'source')
  await mkdir(source)
  return {
    root,
    source,
    importer: new FeatureImport(join(root, 'staging')),
    signal: new AbortController().signal,
  }
}

test('普通 Markdown 自动包装为轻量能力，来源字节保持不变', async () => {
  const { source, importer, signal } = await fixture()
  const path = join(source, '报告.md')
  const body = '# 报告规范\r\n\r\n先核对事实，再写结论。\r\n'
  await writeFile(path, body)
  const prepared = await importer.prepare(path, signal)
  try {
    expect(prepared.definition.source).toBe('markdown')
    expect(prepared.definition.name).toBe('报告')
    expect(await readFile(path, 'utf8')).toBe(body)
    expect(
      await importer.readInstructions(prepared.directory, prepared.definition.instructions)
    ).toBe(body)
    expect(
      JSON.parse(await readFile(join(prepared.directory, 'package.json'), 'utf8')).agentSkill
        .instructions
    ).toBe('报告.md')
  } finally {
    await prepared.release()
  }
})

test('直接选择 feature.json 按整个本机包解析，ZIP 单目录辅助 package.json 隔离在 Skill 内', async () => {
  const { source, root, importer, signal } = await fixture()
  const manifest = join(source, 'feature.json')
  await writeFile(
    manifest,
    JSON.stringify({
      schemaVersion: 1,
      id: 'writer',
      name: 'Writer',
      version: '1.0.0',
      description: 'Write a note',
      instructions: 'guide.md',
    })
  )
  await writeFile(join(source, 'guide.md'), 'Write clearly.')
  const native = await importer.prepare(manifest, signal)
  try {
    expect(await importer.readInstructions(native.directory, native.definition.instructions)).toBe(
      'Write clearly.'
    )
  } finally {
    await native.release()
  }
  const zip = new JSZip()
  zip.file('review/SKILL.md', '---\nname: review\ndescription: Review\n---\nRead checks.md.')
  zip.file('review/checks.md', 'Review the note.')
  zip.file('review/package.json', '{"scripts":{"postinstall":"exit 1"}}')
  const archive = join(root, 'review.zip')
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
  const codex = await importer.prepare(archive, signal)
  try {
    expect(codex.definition.instructions).toBe('codex/SKILL.md')
    expect(await readFile(join(codex.directory, 'codex/checks.md'), 'utf8')).toBe(
      'Review the note.'
    )
    expect(
      JSON.parse(await readFile(join(codex.directory, 'package.json'), 'utf8')).scripts
    ).toBeUndefined()
  } finally {
    await codex.release()
  }
})

test('平台分享引用拒绝附带安装地址，不能转成普通 Feature 或自动下载', async () => {
  const { source, importer, signal } = await fixture()
  await writeFile(
    join(source, 'feature.json'),
    JSON.stringify({
      format: 'velaros-feature-reference/v1',
      source: 'official',
      id: '@velaros-ai/skill-office',
      url: 'https://example.invalid/alternate',
    })
  )
  await expect(importer.prepare(source, signal)).rejects.toThrow('url')
})

test('Codex 元数据映射展示和依赖，调用策略不成为权限；正文、脚本与相对目录保留', async () => {
  const { source, importer, signal } = await fixture()
  const body =
    '---\nname: report-review\ndescription: Review actual evidence\n---\nRead [reference](references/guide.md), then use scripts/check.mjs.\n'
  await mkdir(join(source, 'agents'))
  await mkdir(join(source, 'references'))
  await mkdir(join(source, 'scripts'))
  await writeFile(join(source, 'SKILL.md'), body)
  await writeFile(join(source, 'references/guide.md'), 'Reference bytes')
  await writeFile(
    join(source, 'scripts/check.mjs'),
    "throw new Error('This must not execute during import')"
  )
  await writeFile(
    join(source, 'agents/openai.yaml'),
    'interface:\n  display_name: 证据审查\n  short_description: 检查报告证据\n  default_prompt: 最终交付前审查证据\npolicy:\n  allow_implicit_invocation: false\ndependencies:\n  tools:\n    - type: mcp\n      value: sample\n'
  )
  const prepared = await importer.prepare(source, signal)
  try {
    expect(prepared.definition.name).toBe('证据审查')
    expect(prepared.definition.prompt).toBe('最终交付前审查证据')
    expect(Object.hasOwn(prepared.definition, 'implicit')).toBe(false)
    expect(prepared.definition.diagnostics.length).toBe(1)
    expect(await readFile(join(prepared.directory, 'SKILL.md'), 'utf8')).toBe(body)
    expect(await readFile(join(prepared.directory, 'references/guide.md'), 'utf8')).toBe(
      'Reference bytes'
    )
    expect(await readdir(source)).not.toContain('package.json')
  } finally {
    await prepared.release()
  }
})

test('原生 Feature 的文本入口和代码贡献分别编译到运行包', async () => {
  const { source, importer, signal } = await fixture()
  await writeFile(
    join(source, 'feature.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'diagram',
      name: '图示',
      description: '图示说明',
      version: '1.0.0',
      instructions: 'guide.md',
      runtime: {
        modules: [{ module: 'feature:diagram', entry: 'provider.mjs', contract: 'provider.d.ts' }],
        sdkCapabilities: ['velaros:widget'],
      },
    })
  )
  await writeFile(join(source, 'guide.md'), 'Read the actual data.')
  const prepared = await importer.prepare(source, signal)
  try {
    const runtime = JSON.parse(await readFile(join(prepared.directory, 'package.json'), 'utf8'))
    expect(runtime.agentSkill.capabilities[0].module).toBe('feature:diagram')
    expect(runtime.agentSkill.sdkCapabilities).toEqual(['velaros:widget'])
    expect(runtime.agentSkill.instructions).toBe('guide.md')
  } finally {
    await prepared.release()
  }
})

test('来源中逃逸的资源链接和清单路径均拒绝，失败清理暂存副本', async () => {
  const { root, source, importer, signal } = await fixture()
  await writeFile(join(source, 'SKILL.md'), '---\nname: example\ndescription: Example\n---\nHello')
  await mkdir(join(root, 'outside'))
  await symlink(join(root, 'outside'), join(source, 'escape'), 'junction')
  await expect(importer.prepare(source, signal)).rejects.toThrow('escapes')
  expect(await readdir(join(root, 'staging'))).toEqual([])
  await rm(join(source, 'escape'))
  await writeFile(
    join(source, 'feature.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'example',
      name: 'Example',
      description: '',
      version: '1.0.0',
      instructions: '../secret.md',
    })
  )
  await expect(importer.prepare(source, signal)).rejects.toThrow('inside')
})

test('双点开头的普通资源目录仍完整复制，不当成父目录逃逸', async () => {
  const { source, importer, signal } = await fixture()
  await writeFile(
    join(source, 'SKILL.md'),
    '---\nname: example\ndescription: Example\n---\nRead ..notes/guide.md.'
  )
  await mkdir(join(source, '..notes'))
  await writeFile(join(source, '..notes', 'guide.md'), 'Resource inside the package')
  const prepared = await importer.prepare(source, signal)
  try {
    expect(await readFile(join(prepared.directory, '..notes', 'guide.md'), 'utf8')).toBe(
      'Resource inside the package'
    )
    expect(await importer.readInstructions(prepared.directory, '..notes/guide.md')).toBe(
      'Resource inside the package'
    )
  } finally {
    await prepared.release()
  }
})

test('导入 ZIP 与映射到 node_modules 的包名采用相同的跨平台文件名规则', async () => {
  const { root, source, importer, signal } = await fixture()
  const zip = new JSZip().file('SKILL.md', 'Notes').file('docs/CoM¹.txt', 'Reference')
  const archive = join(root, 'notes.zip')
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
  await expect(importer.prepare(archive, signal)).rejects.toThrow('unsafe')

  await writeFile(join(source, 'SKILL.md'), 'Read the notes.')
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: '@studio/notes',
      version: '1.0.0',
      agentSkill: { instructions: 'SKILL.md' },
      dependencies: { '@studio/con.txt': '1.0.0' },
    })
  )
  await expect(importer.prepare(source, signal)).rejects.toThrow(
    'Invalid portable npm package path'
  )
  expect(await readdir(join(root, 'staging'))).toEqual([])
})

test('源目录内双点开头的暂存位置仍被拒绝，拒绝前不创建副本', async () => {
  const { source, signal } = await fixture()
  await writeFile(join(source, 'SKILL.md'), '---\nname: example\ndescription: Example\n---\nHello')
  const importer = new FeatureImport(join(source, '..staging'))
  await expect(importer.prepare(source, signal)).rejects.toThrow(
    'Feature staging directory cannot be inside the source'
  )
  expect(await readdir(source)).toEqual(['SKILL.md'])
})

for (const extension of ['zip', 'skill']) {
  test(`${extension} 包自动识别 Codex 格式并保留元数据、脚本和参考资料`, async () => {
    const { root, importer, signal } = await fixture()
    const zip = new JSZip()
    const prefix = extension === 'zip' ? 'review-skill/' : ''
    const body =
      '---\nname: evidence-review\ndescription: Review evidence\n---\nRead references/guide.md before running scripts/check.mjs.\n'
    zip.file(`${prefix}SKILL.md`, body)
    zip.file(
      `${prefix}agents/openai.yaml`,
      'interface:\n  display_name: EvidenceReview\n  default_prompt: Check final evidence\npolicy:\n  allow_implicit_invocation: false\n'
    )
    zip.file(`${prefix}references/guide.md`, 'Original reference bytes')
    zip.file(`${prefix}scripts/check.mjs`, 'export const evidence = true;')
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const path = join(root, `review.${extension}`)
    await writeFile(path, bytes)
    const prepared = await importer.prepare(path, signal)
    try {
      expect(prepared.definition.id).toBe('evidence-review')
      expect(prepared.definition.name).toBe('EvidenceReview')
      expect(prepared.definition.source).toBe('codex')
      expect(Object.hasOwn(prepared.definition, 'implicit')).toBe(false)
      expect(prepared.definition.prompt).toBe('Check final evidence')
      expect(
        await importer.readInstructions(prepared.directory, prepared.definition.instructions)
      ).toBe(body)
      expect(await readFile(join(prepared.directory, 'references/guide.md'), 'utf8')).toBe(
        'Original reference bytes'
      )
      expect(await readFile(join(prepared.directory, 'scripts/check.mjs'), 'utf8')).toBe(
        'export const evidence = true;'
      )
      expect((await readFile(path)).toString('base64')).toBe(bytes.toString('base64'))
    } finally {
      await prepared.release()
    }
    expect(await readdir(join(root, 'staging'))).toEqual([])
  })
}

test('ZIP 原生 Feature 保留模块和宿主 SDK 贡献', async () => {
  const { root, importer, signal } = await fixture()
  const zip = new JSZip()
  zip.file(
    'feature.json',
    JSON.stringify({
      schemaVersion: 1,
      id: 'diagram',
      name: 'Diagram',
      description: 'Diagrams',
      version: '1.0.0',
      instructions: 'guide.md',
      runtime: {
        modules: [{ module: 'feature:diagram', entry: 'provider.mjs', contract: 'provider.d.ts' }],
        sdkCapabilities: ['velaros:widget'],
      },
    })
  )
  zip.file('guide.md', 'Use the diagram provider.')
  zip.file('provider.mjs', 'export async function show(){return null}')
  zip.file('provider.d.ts', '/** @OperationEffect none */\nexport function show():Promise<null>')
  const path = join(root, 'diagram.zip')
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  const prepared = await importer.prepare(path, signal)
  try {
    const pkg = JSON.parse(await readFile(join(prepared.directory, 'package.json'), 'utf8'))
    expect(pkg.agentSkill.capabilities[0].module).toBe('feature:diagram')
    expect(pkg.agentSkill.sdkCapabilities).toEqual(['velaros:widget'])
    expect(await readFile(join(prepared.directory, 'provider.mjs'), 'utf8')).toContain(
      'function show'
    )
  } finally {
    await prepared.release()
  }
})

test('ZIP 路径逃逸、链接、大小写重复和伪造的超量资源在私有暂存阶段拒绝', async () => {
  const { root, importer, signal } = await fixture()
  const unsafe = [
    new JSZip().file('../escaped.md', 'escape', { createFolders: false }),
    new JSZip().file('link', '../outside', { unixPermissions: 0o120777 }),
    new JSZip().file('Readme.md', 'first').file('README.md', 'second'),
  ]
  for (const [index, zip] of unsafe.entries()) {
    zip.file('SKILL.md', '---\nname: bad\ndescription: Bad\n---\nNo')
    const path = join(root, `unsafe-${index}.skill`)
    await writeFile(path, await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX' }))
    await expect(importer.prepare(path, signal)).rejects.toThrow()
    expect(await readdir(join(root, 'staging'))).toEqual([])
  }
  const zip = new JSZip().file('SKILL.md', '---\nname: oversized\ndescription: Too big\n---\nNo')
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  bytes.writeUInt32LE(3 * 1024 * 1024 * 1024, central + 24)
  const path = join(root, 'oversized.zip')
  await writeFile(path, bytes)
  await expect(importer.prepare(path, signal)).rejects.toThrow('limits')
  expect(await readdir(join(root, 'staging'))).toEqual([])
  expect(await readdir(root)).not.toContain('escaped.md')
})

test('损坏的 .skill 和含多个独立 Skill 的压缩包不能发布半成品', async () => {
  const { root, importer, signal } = await fixture()
  const broken = join(root, 'broken.skill')
  await writeFile(broken, 'not a ZIP archive')
  await expect(importer.prepare(broken, signal)).rejects.toThrow()
  const zip = new JSZip().file('one/SKILL.md', '# One').file('two/SKILL.md', '# Two')
  const path = join(root, 'multiple.zip')
  await writeFile(path, await zip.generateAsync({ type: 'nodebuffer' }))
  await expect(importer.prepare(path, signal)).rejects.toThrow('one Feature')
  expect(await readdir(join(root, 'staging'))).toEqual([])
})
