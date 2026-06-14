/**
 * @test-meta
 * title: Git 远端认证配置
 * summary: 主进程 · Git：验证远端操作优先使用显式 SSH 命令，否则使用私钥路径生成 GIT_SSH_COMMAND。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

async function loadResolveGitSshCommand() {
  ;(globalThis as any).Log ??= {
    tag: () => ({
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    }),
  }

  const module = await import('../../../../../main/workspace/storage/git/CommandRunner')
  return module.resolveGitSshCommand
}

test('resolveGitSshCommand prefers explicit ssh command over private key path', async () => {
  const resolveGitSshCommand = await loadResolveGitSshCommand()

  assert.equal(
    resolveGitSshCommand({
      sshCommand: 'ssh -F ~/.ssh/config.velaros',
      privateKeyPath: '~/.ssh/id_ed25519',
    }),
    'ssh -F ~/.ssh/config.velaros'
  )
})

test('resolveGitSshCommand builds ssh command from private key path', async () => {
  const resolveGitSshCommand = await loadResolveGitSshCommand()

  assert.match(
    resolveGitSshCommand({
      privateKeyPath: '~/.ssh/id_ed25519',
    }),
    /^ssh -i '.+\/\.ssh\/id_ed25519' -o IdentitiesOnly=yes$/u
  )
})

test('resolveGitSshCommand keeps legacy ssh key path as private key fallback', async () => {
  const resolveGitSshCommand = await loadResolveGitSshCommand()

  assert.match(
    resolveGitSshCommand({
      sshKeyPath: '~/.ssh/id_rsa',
    }),
    /^ssh -i '.+\/\.ssh\/id_rsa' -o IdentitiesOnly=yes$/u
  )
})
