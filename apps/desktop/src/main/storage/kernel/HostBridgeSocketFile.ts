import { chmod, mkdir, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** HostBridge 的默认 Unix socket 路径（用户目录下的 VelarOS 私有目录）。 */
function defaultHostBridgeSocketPath(): string {
  return join(homedir(), '.velaros', 'host-bridge.sock')
}

/**
 * 备好 socket 文件位：建父目录 + 清掉上次残留。
 *
 * 监听前调用；残留文件不清会让 listen 直接 EADDRINUSE。
 */
async function prepareHostBridgeSocketPath(socketPath: string): Promise<void> {
  await mkdir(dirname(socketPath), { recursive: true })
  await unlink(socketPath).catch(() => undefined)
}

/** 收紧 socket 权限到仅本用户可读写（本机 loopback 面的最小暴露）。 */
async function restrictHostBridgeSocketPath(socketPath: string): Promise<void> {
  await chmod(socketPath, 0o600)
}

/** 挂断时清掉 socket 文件；不存在即无操作。 */
async function removeHostBridgeSocketPath(socketPath: string): Promise<void> {
  await unlink(socketPath).catch(() => undefined)
}

export {
  defaultHostBridgeSocketPath,
  prepareHostBridgeSocketPath,
  removeHostBridgeSocketPath,
  restrictHostBridgeSocketPath,
}
