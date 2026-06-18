/**
 * @test-meta
 * title: 系统原子文件工具编码处理
 * summary: Main · System：验证系统 read/edit 能处理 Windows 常见 UTF-16 文本并保留原编码。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { createLocalSystemKernel, type ToolContext } from '@velaros/system-tools'

import { executeAtomicEdit } from '../../../../packages/system-tools/src/atomic/Edit'
import { executeAtomicGrep } from '../../../../packages/system-tools/src/atomic/Grep'
import { executeAtomicRead } from '../../../../packages/system-tools/src/atomic/Read'
import { executeAtomicWrite } from '../../../../packages/system-tools/src/atomic/Write'

function encodeUtf16LeNoBom(value: string): Buffer {
  return Buffer.from(value, 'utf16le')
}

function decodeUtf16LeNoBom(value: Buffer): string {
  return value.toString('utf16le')
}

function createSystemEditContext(): ToolContext {
  return {
    abortSignal: new AbortController().signal,
    workspace: {} as ToolContext['workspace'],
    system: {
      getOverview: () => ({ activeWorkspaceRoot: null }),
    } as ToolContext['system'],
    execution: null,
  }
}

test('system atomic read decodes BOM-less UTF-16LE instead of treating it as binary', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-encoding-read-'))
  try {
    const path = join(rootPath, 'windows-source.cpp')
    await writeFile(path, encodeUtf16LeNoBom('// Created on Windows\n#include "camera.h"\n'))

    const result = await executeAtomicRead({ path, startLine: 1, endLine: 2 })

    assert.equal(result.content, '// Created on Windows\n#include "camera.h"')
    assert.equal(result.totalLines, 3)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('system atomic edit preserves BOM-less UTF-16LE encoding', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-encoding-edit-'))
  try {
    const path = join(rootPath, 'windows-source.cpp')
    await writeFile(path, encodeUtf16LeNoBom('alpha\nbeta\n'))

    const result = await executeAtomicEdit(
      {
        path,
        oldText: 'beta',
        newText: 'gamma',
        expectedReplacements: 1,
      },
      createSystemEditContext()
    )

    const updatedBytes = await readFile(path)
    assert.equal(result.replacements, 1)
    assert.equal(decodeUtf16LeNoBom(updatedBytes), 'alpha\ngamma\n')
    assert.equal(updatedBytes.includes(0), true)
    assert.equal(updatedBytes.toString('utf-8').includes('gamma'), false)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('system atomic write preserves existing BOM-less UTF-16LE encoding on overwrite', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-encoding-write-'))
  try {
    const path = join(rootPath, 'windows-source.cpp')
    await writeFile(path, encodeUtf16LeNoBom('old windows source line\n'))

    const result = await executeAtomicWrite(
      {
        path,
        content: 'new windows source line\n',
        overwrite: true,
      },
      createSystemEditContext()
    )

    const updatedBytes = await readFile(path)
    assert.equal(result.created, false)
    assert.equal(result.changed, true)
    assert.equal(decodeUtf16LeNoBom(updatedBytes), 'new windows source line\n')
    assert.equal(updatedBytes.includes(0), true)
    assert.equal(updatedBytes.toString('utf-8').includes('new'), false)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('system atomic edit adapts LF oldText to CRLF files without rewriting other line endings', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-encoding-crlf-'))
  try {
    const path = join(rootPath, 'script.ps1')
    await writeFile(path, 'alpha\r\nbeta\r\ngamma\r\n')

    await executeAtomicEdit(
      {
        path,
        oldText: 'alpha\nbeta',
        newText: 'one\ntwo',
        expectedReplacements: 1,
      },
      createSystemEditContext()
    )

    const updated = await readFile(path, 'utf-8')
    assert.equal(updated, 'one\r\ntwo\r\ngamma\r\n')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('local system global content search decodes BOM-less UTF-16LE files', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-encoding-search-'))
  try {
    const path = join(rootPath, 'windows-source.cpp')
    await writeFile(path, encodeUtf16LeNoBom('// camera marker\nint main() {}\n'))
    const kernel = createLocalSystemKernel({ cwd: rootPath })

    const result = await kernel.globalSearch({
      rootPath,
      query: 'camera marker',
      mode: 'content',
      limit: 10,
      maxDepth: 2,
      maxResultsPerFile: 5,
    })

    assert.equal(result.count, 1)
    assert.equal(result.matches?.[0]?.path, 'windows-source.cpp')
    assert.equal(result.matches?.[0]?.excerpt, '// camera marker')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})

test('system atomic grep decodes BOM-less UTF-16LE file content', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-encoding-grep-'))
  try {
    const path = join(rootPath, 'windows-source.cpp')
    await writeFile(path, encodeUtf16LeNoBom('// direct grep marker\nint main() {}\n'))

    const result = await executeAtomicGrep(
      {
        path,
        pattern: 'grep marker',
        limit: 10,
      },
      createSystemEditContext()
    )

    assert.equal(result.count, 1)
    assert.equal(result.matches[0]?.line, 1)
    assert.equal(result.matches[0]?.excerpt, '// direct grep marker')
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
