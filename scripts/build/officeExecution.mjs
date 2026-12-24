// 用途：将锁定的 Platform Office 入口、文档引擎与分发资源打入官方归档。
import assert from 'node:assert/strict'
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { installedPackage } from './externalEsmArchive.mjs'

const external = ['@napi-rs/canvas', 'pdfjs-dist/legacy/build/pdf.mjs']

export async function buildOfficeExecution(repository, directory) {
  await mkdir(directory, { recursive: true })
  const capabilities = installedPackage('@velaros-ai/capabilities', repository)
  const pdf = installedPackage('pdfjs-dist', capabilities.root)
  const canvas = installedPackage('@napi-rs/canvas', capabilities.root)
  const result = await build({
    absWorkingDir: repository,
    entryPoints: ['resources/plugins/office/execute.mjs'],
    outdir: directory,
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    outExtension: { '.js': '.mjs' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    minify: true,
    legalComments: 'eof',
    metafile: true,
    external,
    banner: {
      js: "import { createRequire as makeRequire } from 'node:module'; const require = makeRequire(import.meta.url);",
    },
  })
  for (const output of Object.values(result.metafile.outputs))
    for (const { path, external: outside } of output.imports)
      if (outside)
        assert(
          isBuiltin(path) || external.includes(path),
          `Office 执行归档有未绑定的外部模块：${path}`
        )

  for (const name of [
    'package.json',
    'LICENSE',
    'legacy/build/pdf.mjs',
    'legacy/build/pdf.worker.mjs',
    'cmaps',
    'standard_fonts',
    'wasm',
    'iccs',
  ])
    await cp(join(pdf.root, name), join(directory, 'pdfjs-dist', name), { recursive: true })
  // 图形 JS 胶水随 Office 固定，原生库借用同版宿主图片能力使用的签名二进制。
  assert.equal(
    canvas.manifest.version,
    installedPackage('@napi-rs/canvas', repository).manifest.version
  )
  for (const name of await readdir(canvas.root))
    if (name.endsWith('.js') || ['LICENSE', 'package.json'].includes(name))
      await cp(join(canvas.root, name), join(directory, 'canvas', name))
  await writeLicenses(repository, directory, capabilities, result.metafile.inputs, [pdf, canvas])
  await cp(join(repository, 'resources/plugins/office/launch.mjs'), join(directory, 'launch.mjs'))
}

async function writeLicenses(repository, directory, capabilities, inputs, resources) {
  const packages = new Set(resources.map((item) => item.root))
  for (const path of Object.keys(inputs)) {
    // esbuild metafile 路径使用 POSIX 分隔符，包括嵌套的 bundledDependencies。
    const pkg = path.match(/^(.*\bnode_modules\/(?:@[^/]+\/)?[^/]+)\//u)
    if (pkg) packages.add(resolve(repository, pkg[1]))
  }
  const sources = []
  for (const base of [...packages].sort()) {
    const { name, version, license } = JSON.parse(
      await readFile(join(base, 'package.json'), 'utf8')
    )
    sources.push({ name, version, license })
    for (const file of await readdir(base)) {
      if (/^(?:licen[cs]e|copying|notice)(?:$|[._-])/iu.test(file))
        await cp(join(base, file), join(directory, 'licenses', `${name}@${version}`, file), {
          recursive: true,
        })
    }
  }
  const pptx = join(capabilities.root, 'office/vendor/pptxgenjs')
  const target = join(directory, 'licenses/pptxgenjs')
  await cp(join(pptx, 'README.md'), join(target, 'README.md'))
  const vendor = await readFile(join(pptx, 'pptxgen.es.js'), 'utf8')
  const notices = (vendor.match(/\/\*[\s\S]*?\*\//gu) ?? []).filter(
    (block) =>
      block.includes('Copyright (c) Microsoft Corporation') || block.includes('PptxGenJS (C)')
  )
  assert.equal(notices.length, 2, 'Office 归档缺少 PowerPoint 生成器版权声明')
  await writeFile(join(target, 'LICENSE'), notices.join('\n'))
  await cp(join(repository, 'LICENSE'), join(directory, 'licenses/VelarOS-LICENSE'))
  await writeFile(
    join(directory, 'sources.json'),
    JSON.stringify({ platform: capabilities.manifest.version, packages: sources }, null, 2) + '\n'
  )
}
