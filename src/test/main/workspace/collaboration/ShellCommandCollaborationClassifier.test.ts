/**
 * @test-meta
 * title: Shell 命令协作分类器
 * summary: 主进程 · 工作区协作：验证 Git 和文件变更命令映射到中心协作资源。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { classifyShellCollaborationOperations } from '../../../../main/workspace/collaboration'

test('classifyShellCollaborationOperations maps branch-moving git commands to git-head leases', () => {
  for (const command of [
    'git switch feature/a',
    'git checkout main',
    'git pull --ff-only --autostash',
    'git reset HEAD~1',
  ]) {
    const operations = classifyShellCollaborationOperations({
      command,
      cwd: '/repo',
      rootPath: '/repo',
    })

    assert.equal(operations.some((operation) => operation.resourceKind === 'git-head'), true)
  }
})

test('classifyShellCollaborationOperations maps destructive history git commands to git-history leases', () => {
  for (const command of [
    'git reset --hard HEAD~1',
    'git rebase main',
    'git revert HEAD',
    'git push --force-with-lease',
  ]) {
    const operations = classifyShellCollaborationOperations({
      command,
      cwd: '/repo',
      rootPath: '/repo',
    })

    assert.equal(operations.some((operation) => operation.resourceKind === 'git-history'), true)
  }
})

test('classifyShellCollaborationOperations keeps readonly commands out of exclusive leases', () => {
  const operations = classifyShellCollaborationOperations({
    command: 'git status --short && git diff -- src/main/index.ts',
    cwd: '/repo',
    rootPath: '/repo',
  })

  assert.deepEqual(operations, [])
})
