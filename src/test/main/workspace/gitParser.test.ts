/**
 * @test-meta
 * title: 版本库解析器
 * summary: 主进程 · 工作区集成：验证版本库解析器的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { GitParser } from '../../../main/workspace/storage/git/Parser'

test('GitParser normalizes unborn branch headers from git status', () => {
  const parser = new GitParser()

  const noCommitsYet = parser.createStatusResult('## No commits yet on master')
  assert.equal(noCommitsYet.branch, 'master')
  assert.equal(noCommitsYet.changedFiles, 0)

  const initialCommit = parser.createStatusResult('## Initial commit on main')
  assert.equal(initialCommit.branch, 'main')
})

test('GitParser parses short rename entries into original and target paths', () => {
  const parser = new GitParser()
  const status = parser.createStatusResult(
    [
      '## main',
      'RM src/renderer/OldPanel.tsx -> src/renderer/NewPanel.tsx',
      ' M docs/path -> label.md',
    ].join('\n')
  )

  assert.deepEqual(status.entries[0], {
    indexStatus: 'R',
    workTreeStatus: 'M',
    originalPath: 'src/renderer/OldPanel.tsx',
    path: 'src/renderer/NewPanel.tsx',
  })
  assert.deepEqual(status.entries[1], {
    indexStatus: ' ',
    workTreeStatus: 'M',
    path: 'docs/path -> label.md',
  })
})
