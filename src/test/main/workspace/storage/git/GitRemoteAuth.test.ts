/**
 * @test-meta
 * title: Git 远端认证配置
 * summary: 主进程 · Git：验证远端操作支持 GitHub Access Token 和 SSH 私钥认证。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

async function loadGitRemoteAuthHelpers() {
  ;(globalThis as any).Log ??= {
    tag: () => ({
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    }),
  }

  const module = await import('../../../../../main/workspace/storage/git/CommandRunner')
  return {
    applyGitHubTokenAuthEnv: module.applyGitHubTokenAuthEnv,
    resolveGitSshCommand: module.resolveGitSshCommand,
  }
}

test('resolveGitSshCommand builds ssh command from private key path', async () => {
  const { resolveGitSshCommand } = await loadGitRemoteAuthHelpers()

  assert.match(
    resolveGitSshCommand({
      privateKeyPath: '~/.ssh/id_ed25519',
    }),
    /^ssh -i '.+\/\.ssh\/id_ed25519' -o IdentitiesOnly=yes$/u
  )
})

test('resolveGitSshCommand keeps legacy ssh key path as private key fallback', async () => {
  const { resolveGitSshCommand } = await loadGitRemoteAuthHelpers()

  assert.match(
    resolveGitSshCommand({
      sshKeyPath: '~/.ssh/id_rsa',
    }),
    /^ssh -i '.+\/\.ssh\/id_rsa' -o IdentitiesOnly=yes$/u
  )
})

test('applyGitHubTokenAuthEnv injects GitHub HTTPS token through temporary git config', async () => {
  const { applyGitHubTokenAuthEnv } = await loadGitRemoteAuthHelpers()
  const env = applyGitHubTokenAuthEnv(
    {
      GIT_CONFIG_COUNT: '2',
    },
    {
      githubToken: ' ghp_test/token ',
    }
  )

  assert.equal(env.GIT_TERMINAL_PROMPT, '0')
  assert.equal(env.GIT_CONFIG_COUNT, '3')
  assert.equal(
    env.GIT_CONFIG_KEY_2,
    'url.https://x-access-token:ghp_test%2Ftoken@github.com/.insteadOf'
  )
  assert.equal(env.GIT_CONFIG_VALUE_2, 'https://github.com/')
})
