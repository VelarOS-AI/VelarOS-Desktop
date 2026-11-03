import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { app } from 'electron'

import { isNonBlankString } from '@velaros-ai/velaros/core'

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
  const value = Number(process.env['VELAR_HOOKS_PORT'] ?? '48741')
  return Number.isInteger(value) && value >= 0 && value <= 65_535 ? value : 48741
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
