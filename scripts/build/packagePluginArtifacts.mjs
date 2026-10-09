// 用途：构建完整 MarkItDown 插件归档，Skill、运行时、清单与哈希一同发布。
import { createHash } from 'node:crypto'
import { cp, chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { c as archive } from 'tar'

import { checkPython, installPythonPackages, preparePython } from './pythonRuntime.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const output = join(root, 'artifacts/plugins')
await mkdir(output, { recursive: true })
const stage = await mkdtemp(join(output, '.prepare-'))
try {
  const source = join(root, 'resources/plugins/markitdown')
  const manifest = JSON.parse(await readFile(join(source, 'plugin.json'), 'utf8'))
  await cp(source, stage, { recursive: true })
  const target = `${process.platform}-${process.arch}`
  const runtime = join(stage, 'resources/markitdown', `markitdown-${target}`)
  await preparePython(runtime, join(root, 'build/cache/python'))
  await installPythonPackages(
    runtime,
    ['markitdown[docx,pptx,xlsx,xls,pdf,outlook]==0.1.8', 'requests==2.34.2'],
    join(root, 'build/cache/pip')
  )
  await checkPython(
    runtime,
    'from markitdown import MarkItDown; import io; assert "hello" in MarkItDown().convert_stream(io.BytesIO(b"hello"), file_extension=".txt").text_content',
    60_000
  )
  await writeFile(
    join(runtime, 'package.json'),
    JSON.stringify({
      name: `markitdown-${target}`,
      version: manifest.version,
      runtimeVersion: '0.1.8',
      private: true,
    }) + '\n'
  )
  await mkdir(join(runtime, 'bin'))
  const launcher = join(
    runtime,
    'bin',
    process.platform === 'win32' ? 'markitdown.cmd' : 'markitdown'
  )
  await writeFile(
    launcher,
    process.platform === 'win32'
      ? '@echo off\r\n"%~dp0..\\python\\python.exe" -I -m markitdown %*\r\n'
      : '#!/bin/sh\nset -eu\nSCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$SCRIPT_DIR/../python/bin/python3" -I -m markitdown "$@"\n'
  )
  await chmod(launcher, 0o755)
  const file = `markitdown-${target}-${manifest.version}.tar.gz`
  const temporaryArchive = join(output, `.${file}.tmp`)
  await archive(
    {
      file: temporaryArchive,
      cwd: stage,
      gzip: true,
      portable: true,
      follow: true,
      mtime: new Date(0),
    },
    (await readdir(stage)).sort()
  )
  const bytes = await readFile(temporaryArchive)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const destination = join(output, file)
  const existing = await readFile(destination).catch((error) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (existing && createHash('sha256').update(existing).digest('hex') !== sha256)
    throw new Error('Plugin version already has different bytes; increase plugin.json version')
  await writeFile(destination, bytes)
  await rm(temporaryArchive)
  await writeFile(
    join(output, `manifest-${target}.json`),
    JSON.stringify(
      {
        plugins: {
          markitdown: {
            version: manifest.version,
            platforms: { [target]: { file, sha256, size: bytes.length } },
          },
        },
      },
      null,
      2
    ) + '\n'
  )
  console.log(JSON.stringify({ file: destination, sha256, size: bytes.length }))
} finally {
  await rm(stage, { recursive: true, force: true })
}
