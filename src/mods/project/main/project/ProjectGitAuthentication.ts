import { execa } from 'execa'

import { shellEnvironment } from '../../../../main/platform/bootstrap/assembly/SharedResources'

export type GitHubCliAuthProbe = () => Promise<boolean>

export async function isGitHubCliAuthenticated(): Promise<boolean> {
  try {
    const env = await shellEnvironment.getEnvironment()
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
