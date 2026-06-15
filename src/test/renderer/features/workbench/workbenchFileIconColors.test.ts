/**
 * @test-meta
 * title: Workbench file icon colors
 * summary: 渲染层 · 工作台：文件树与提交列表的文档、文本和普通文件图标保留蓝色语义色。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(relativePath: string): string {
  return readFileSync(resolve(RendererDir, relativePath), 'utf8')
}

test('workbench file icon variables keep document text and generic files blue', () => {
  const styles = readRendererFile('styles/features/workbench/WorkbenchPage.module.css')

  assert.match(styles, /--workbench-file-document:\s*var\(--status-blue\)/u)
  assert.match(styles, /--workbench-file-text:\s*var\(--status-blue\)/u)
  assert.match(styles, /--workbench-file-generic:\s*var\(--status-blue\)/u)
  assert.match(
    styles,
    /\.treeFileIcon\[data-kind='document'\],[\s\S]*?\.commitFileIcon\[data-kind='document'\]\s*\{[\s\S]*?color:\s*var\(--workbench-file-document\)/u
  )
  assert.match(
    styles,
    /\.treeFileIcon\[data-kind='text'\],[\s\S]*?\.commitFileIcon\[data-kind='text'\]\s*\{[\s\S]*?color:\s*var\(--workbench-file-text\)/u
  )
  assert.match(
    styles,
    /\.treeFileIcon\[data-kind='generic'\],[\s\S]*?\.commitFileIcon\[data-kind='generic'\]\s*\{[\s\S]*?color:\s*var\(--workbench-file-generic\)/u
  )
  assert.doesNotMatch(styles, /--workbench-file-generic:\s*var\(--workbench-text-muted\)/u)
  assert.doesNotMatch(styles, /data-kind='document'\][\s\S]{0,220}color:\s*var\(--muted-foreground\)/u)
})
