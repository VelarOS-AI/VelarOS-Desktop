import type { CloudAccountState } from './cloudAccountModel'

type CloudAuthenticationGateMode = 'content' | 'loading' | 'sign-in' | 'unavailable'

export function isCloudAccountAuthenticated(status: CloudAccountState['status']): boolean {
  return status === 'ready'
}

export function resolveCloudAuthenticationGateMode(
  status: CloudAccountState['status']
): CloudAuthenticationGateMode {
  switch (status) {
    case 'ready':
      return 'content'
    case 'loading':
      return 'loading'
    case 'signed-out':
      return 'sign-in'
    case 'local-only':
      // 本地凭据目录不可用会触发主进程退出；退出完成前及其他本地降级也必须失败关闭。
      return 'unavailable'
  }
}
