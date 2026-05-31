/**
 * @test-meta
 * title: 路径路径包容辅助逻辑
 * summary: 共享 · 工具函数：验证路径路径包容辅助逻辑的核心行为与回归场景。
 * area: shared
 */
import assert from 'node:assert/strict'
import { posix, win32 } from 'node:path'

import { test } from 'bun:test'

import {
  getRelativePathInsideRoot,
  isPathInsideRoot,
  type PathContainmentPlatform,
  toPortableRelativePath,
} from '../../../shared/utils/PathContainmentHelper'

const win32Platform: PathContainmentPlatform = {
  isAbsolute: win32.isAbsolute,
  relative: win32.relative,
  resolve: win32.resolve,
  sep: win32.sep,
}

const posixPlatform: PathContainmentPlatform = {
  isAbsolute: posix.isAbsolute,
  relative: posix.relative,
  resolve: posix.resolve,
  sep: posix.sep,
}

test('PathContainmentHelper treats children and the root itself as inside', () => {
  assert.equal(isPathInsideRoot('/tmp/project', '/tmp/project', posixPlatform), true)
  assert.equal(isPathInsideRoot('/tmp/project', '/tmp/project/src/index.ts', posixPlatform), true)
  assert.equal(getRelativePathInsideRoot('/tmp/project', '/tmp/project', posixPlatform), '.')
  assert.equal(
    getRelativePathInsideRoot('/tmp/project', '/tmp/project/src/index.ts', posixPlatform),
    'src/index.ts'
  )
})

test('PathContainmentHelper rejects same-drive Windows paths outside the root', () => {
  assert.equal(
    isPathInsideRoot('C:\\work\\project', 'C:\\work\\project-other\\file.ts', win32Platform),
    false
  )
  assert.equal(
    isPathInsideRoot('C:\\work\\project', 'C:\\work\\outside\\file.ts', win32Platform),
    false
  )
})

test('PathContainmentHelper rejects Windows paths on a different drive', () => {
  assert.equal(
    isPathInsideRoot('C:\\work\\project', 'D:\\work\\project\\file.ts', win32Platform),
    false
  )
  assert.equal(
    getRelativePathInsideRoot('C:\\work\\project', 'D:\\work\\project\\file.ts', win32Platform),
    null
  )
})

test('PathContainmentHelper formats Windows relative paths for display and storage', () => {
  const relativePath = getRelativePathInsideRoot(
    'C:\\work\\project',
    'C:\\work\\project\\src\\index.ts',
    win32Platform
  )

  assert.equal(relativePath, 'src\\index.ts')
  assert.equal(toPortableRelativePath(relativePath ?? '', win32Platform), 'src/index.ts')
})
