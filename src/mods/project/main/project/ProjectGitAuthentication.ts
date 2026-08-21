import { execa } from 'execa'

import { shellEnvService } from '../../../../main/storage/core/ShellEnv'

export type GitHubCliAuthProbe = () => Promise<boolean>

export async function isGitHubCliAuthenticated(): Promise<boolean> {
  try {
    const env = await shellEnvService.getShellEnv()
    await execa('gh', ['auth', 'status'], {
      env,
      timeout: 3_000,
      maxBuffer: 128 * 1024,
    })
    return true
  } catch {
    // arch-guard:silent-catch-ok gh auth status 失败即表示当前 GitHub CLI 未登录。
    return false
  }
}
