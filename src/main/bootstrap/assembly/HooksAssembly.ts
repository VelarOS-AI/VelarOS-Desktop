import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { app } from 'electron'

import { isNonBlankString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { HookBridge } from '../../adapters/hooks/HookBridge'
import { VelarHookEndpointStore } from '../../adapters/hooks/VelarHookEndpointStore'
import { VelarHookGuideRelay } from '../../adapters/hooks/VelarHookGuideRelay'
import {
  VelarHookHttpServer,
  type VelarHookHttpServerApi,
  type VelarHookHttpServerOptions,
} from '../../adapters/hooks/VelarHookHttpServer'
import { VelarHookRuntime } from '../../adapters/hooks/VelarHookRuntime'
import { VelarHookTaskDeliveryRegistry } from '../../adapters/hooks/VelarHookTaskDeliveryRegistry'
import { sessionAccess } from '../../application/runtime/SessionAccess'

/** 应用唯一的 Hook 事件账、窗口握手、投递回执和用户应答所有者。 */
export function assembleHookState() {
  return {
    velarHookRuntime: new VelarHookRuntime(),
    hookBridge: new HookBridge(),
    hookTaskDelivery: new VelarHookTaskDeliveryRegistry(),
    velarHookGuideRelay: new VelarHookGuideRelay(),
  }
}

function normalizeEnvText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function resolveVelarHookToken(): string {
  return normalizeEnvText(process.env['VELAR_HOOKS_TOKEN']) ?? randomUUID()
}

function resolveVelarHookHttpPort(): number {
  const input = process.env['VELAR_HOOKS_PORT'] ?? '48741'
  const port = Number(input)
  if (isNonBlankString(input) && Number.isInteger(port) && port >= 0 && port <= 65_535) return port

  throw new AppError('VALIDATION', 'VELAR_HOOKS_PORT must be an integer between 0 and 65535.')
}

/**
 * Hook endpoint 文件路径。
 *
 * 这个文件里除了地址还有 token，**它是凭据文件而不是发现文件**，所以住 userData 而不是
 * `tmpdir()`：Linux 上 tmpdir 是 `/tmp` 这种多用户共享的粘滞位目录，固定文件名在共享目录里
 * 是符号链接攻击的经典靶子；崩溃/强杀后残留的陈旧凭据也会一直躺在那儿。
 * userData 是当前用户私有目录（开发态还会被隔离到 `.velaros/data/electron`），文件本身仍是 0600。
 */
function resolveVelarHookEndpointFilePath(): string {
  return (
    normalizeEnvText(process.env['VELAR_HOOKS_ENDPOINT_FILE']) ??
    join(app.getPath('userData'), 'velaros-hooks-endpoint.json')
  )
}

/** 账号能力、命令执行、成员寻址与本机凭据在组合根接线。 */
export function assembleHookTransport(
  options: Pick<VelarHookHttpServerOptions, 'runtime' | 'executeCommand' | 'resolveSessionId'>
): VelarHookHttpServerApi {
  return new VelarHookHttpServer({
    ...options,
    sessionAccess,
    port: resolveVelarHookHttpPort(),
    token: resolveVelarHookToken(),
    endpointStore: new VelarHookEndpointStore(resolveVelarHookEndpointFilePath()),
  })
}
