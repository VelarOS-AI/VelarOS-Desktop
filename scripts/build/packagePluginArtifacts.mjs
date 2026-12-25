// 用途：生成平台原生的官方插件不可变归档和订阅清单，供在线安装与 Pro 离线介质共用。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  chmod,
  cp,
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SkillLimits } from '@velaros-ai/capabilities/skills'
import { c as archive, t as inspect, x as extract } from 'tar'

import {
  assertPackagedSkill,
  nativeTarget,
  officialPlugin,
  pluginIds,
  pluginRuntimePath,
  preparePluginSource,
} from './officialPlugins.mjs'
import { signMacDistributionBinaries } from './macDistributionSignature.mjs'
import {
  packageComputerUseResources,
  verifyComputerUseDriver,
} from './packageComputerUseResources.mjs'
import {
  assertStandardPython,
  checkPython,
  installPythonPackages,
  preparePython,
  prepareStandardPython,
} from './pythonRuntime.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const indexName = `manifest-${nativeTarget}.json`
const maxArchiveBytes = 512 * 1024 * 1024
const markItDownProbe =
  'from markitdown import MarkItDown; import io; assert "hello" in MarkItDown().convert_stream(io.BytesIO(b"hello"), file_extension=".txt").text_content'

export async function fileSha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function prepareMarkItDown(runtime, version, repository) {
  await preparePython(runtime, join(repository, 'build/cache/python'))
  await installPythonPackages(
    runtime,
    ['markitdown[docx,pptx,xlsx,xls,pdf,outlook]==0.1.8', 'requests==2.34.2'],
    join(repository, 'build/cache/pip'),
    ['-I', '-B']
  )
  await writeFile(
    join(runtime, 'package.json'),
    JSON.stringify({
      name: `markitdown-${nativeTarget}`,
      version,
      runtimeVersion: '0.1.8',
      private: true,
    }) + '\n'
  )
  await mkdir(join(runtime, 'bin'))
  const windows = process.platform === 'win32'
  const launcher = join(runtime, 'bin', windows ? 'markitdown.cmd' : 'markitdown')
  await writeFile(
    launcher,
    windows
      ? '@echo off\r\n"%~dp0..\\python\\python.exe" -I -m markitdown %*\r\n'
      : '#!/bin/sh\nset -eu\nSCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$SCRIPT_DIR/../python/bin/python3" -I -m markitdown "$@"\n'
  )
  await chmod(launcher, 0o755)
}

async function prepareRuntime(repository, stage, { id, version }) {
  const runtime = join(stage, pluginRuntimePath(id))
  if (id === 'office') {
    const { buildOfficePreview } = await import('./officePreview.mjs')
    const { buildOfficeExecution } = await import('./officeExecution.mjs')
    await buildOfficeExecution(repository, join(stage, 'resources/office/runtime'))
    await buildOfficePreview(repository, join(stage, 'resources/office/preview'))
  }
  if (id === 'markitdown') await prepareMarkItDown(runtime, version, repository)
  if (id === 'computeruse')
    await cp(await packageComputerUseResources(repository), runtime, { recursive: true })
  if (id === 'python') {
    // 安装器只接受普通文件。发行 Python 的相对别名在归档前展开，避免 tar 生成符号或硬链接。
    await cp(await prepareStandardPython(repository), runtime, {
      recursive: true,
      dereference: true,
    })
  }
}

function archiveName({ id, version }) {
  if (!pluginIds.includes(id) || !/^\d+\.\d+\.\d+$/u.test(version))
    throw new Error(`无效的官方插件身份：${id}@${version}`)
  return `${id}-${nativeTarget}-${version}.tar.gz`
}

async function verifyPackageContents(content, plugin) {
  const { manifest, skill } = plugin
  assert.deepEqual(JSON.parse(await readFile(join(content, 'plugin.json'), 'utf8')), manifest)
  for (const path of manifest.skills) await assertPackagedSkill(content, path, skill)
  if (manifest.id === 'office') {
    for (const entry of [
      'launch.mjs',
      'execute.mjs',
      'pdfjs-dist/legacy/build/pdf.worker.mjs',
      'canvas/index.js',
    ])
      assert(
        (await stat(join(content, 'resources/office/runtime', entry))).isFile(),
        `Office 执行归档缺少 ${entry}`
      )
    const preview = join(content, 'resources/office/preview')
    const entry = await readFile(join(preview, 'index.html'), 'utf8')
    assert.match(
      entry,
      /<script\b[^>]*\bsrc=["']\.\/preview\.js["']/u,
      'Office HTML 未引用归档预览器'
    )
    const script = await stat(join(preview, 'preview.js'))
    assert(script.isFile() && script.size > 0, 'Office 归档缺少预编译预览器')
  }
  const runtime = join(content, pluginRuntimePath(manifest.id))
  if (manifest.id === 'python') await assertStandardPython(runtime)
  if (manifest.id === 'computeruse') await verifyComputerUseDriver(runtime)
  if (manifest.id === 'markitdown') await checkPython(runtime, markItDownProbe, 60_000)
}

// 与安装端共用普通文件/目录、平台归档大小和去重边界，先完整检查再展开、执行发行探针。
async function verifyArchive(file, plugin, temporary) {
  const content = await mkdtemp(join(temporary, 'verify-'))
  try {
    const names = new Set()
    let expanded = 0
    let invalid
    await inspect({
      file,
      strict: true,
      onReadEntry(entry) {
        const name = entry.path.replace(/\/$/u, '')
        const key = name.normalize('NFC').toLowerCase()
        expanded += entry.size
        if (invalid) return
        if (!['File', 'Directory'].includes(entry.type))
          invalid = `不支持的条目类型 ${entry.type}：${name}`
        else if (
          /[:\\]/u.test(name) ||
          name.split('/').some((part) => !part || part === '..' || part === '.')
        )
          invalid = `无效路径：${name}`
        else if (names.has(key)) invalid = `包含重复路径：${name}`
        else if (names.size >= SkillLimits.files) invalid = `文件数量超限：${name}`
        else if (entry.size > SkillLimits.fileBytes)
          invalid = `单个文件超限：${name} (${entry.size} bytes)`
        else if (expanded > SkillLimits.totalBytes) invalid = `解压后大小超限：${expanded} bytes`
        names.add(key)
      },
    })
    if (invalid) throw new Error(`官方插件归档不符合安装边界：${file}，${invalid}`)
    await extract({ file, cwd: content, strict: true, preservePaths: false })
    await verifyPackageContents(content, plugin)
  } finally {
    await rm(content, { recursive: true, force: true })
  }
}

async function artifactRecord(path, manifest) {
  const size = (await stat(path)).size
  if (size <= 0 || size > maxArchiveBytes) throw new Error(`官方插件归档大小超限：${path}`)
  return { file: archiveName(manifest), size, sha256: await fileSha256(path) }
}

export async function buildPluginArtifact(
  repository,
  output,
  plugin,
  existing,
  { signMac = false } = {}
) {
  const { manifest } = plugin
  const file = archiveName(manifest)
  const destination = join(output, file)
  const temporary = await mkdtemp(join(output, '.prepare-'))
  try {
    if (existing?.version === manifest.version) {
      const record = await artifactRecord(destination, manifest)
      assert.deepEqual(record, existing.platforms[nativeTarget], `已登记归档内容不一致：${file}`)
      await verifyArchive(destination, plugin, temporary)
      return record
    }
    // 前次在发布不可变文件后中断时，核对实际归档再补齐清单。
    if (
      await stat(destination).then(
        () => true,
        (error) => {
          if (error.code === 'ENOENT') return false
          throw error
        }
      )
    ) {
      await verifyArchive(destination, plugin, temporary)
      return artifactRecord(destination, manifest)
    }
    const stage = join(temporary, 'package')
    await preparePluginSource(stage, plugin)
    await prepareRuntime(repository, stage, manifest)
    if (signMac) await signMacDistributionBinaries(stage)
    const path = join(temporary, file)
    await archive(
      { file: path, cwd: stage, gzip: true, portable: true, mtime: new Date(0) },
      (await readdir(stage)).sort()
    )
    const record = await artifactRecord(path, manifest)
    await verifyArchive(path, plugin, temporary)
    try {
      await link(path, destination)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      assert.deepEqual(
        await artifactRecord(destination, manifest),
        record,
        `同版本归档已存在且内容不同，请提升版本：${file}`
      )
    }
    return record
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

export async function buildPluginArtifacts(repository = root, { signMac = false } = {}) {
  const output = join(repository, 'artifacts/plugins')
  await mkdir(output, { recursive: true })
  const previous = await readFile(join(output, indexName), 'utf8').then(JSON.parse, (error) => {
    if (error.code !== 'ENOENT') throw error
    return { plugins: {} }
  })
  const plugins = {}
  for (const id of pluginIds) {
    const plugin = await officialPlugin(repository, id)
    const record = await buildPluginArtifact(repository, output, plugin, previous.plugins[id], {
      signMac,
    })
    plugins[id] = { version: plugin.manifest.version, platforms: { [nativeTarget]: record } }
  }
  const stage = await mkdtemp(join(output, '.index-'))
  try {
    await writeFile(join(stage, indexName), JSON.stringify({ plugins }, null, 2) + '\n')
    await rename(join(stage, indexName), join(output, indexName))
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
  return { plugins }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await buildPluginArtifacts(), null, 2))
}
