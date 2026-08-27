import { isAbsolute, resolve } from 'node:path'

import { isNonBlankString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

/**
 * sidecar-host 的进程环境契约。
 *
 * 三个变量、零缺省。缺省在这里一律是 boot 失败而不是回落，理由各不相同：
 *
 *  - `VELAROS_DATA_ROOT`：sidecar 没有 `app.getPath('userData')` 可回落（headless 替身把
 *    它钉成具名拒绝），而「悄悄换一个数据根」意味着用户打开应用看到的是一份空历史——
 *    最坏的一种失败，因为它长得像正常启动。壳把 `velar/desktop.appDataDirectory()` 经这个
 *    变量传进来（0002 §2 数据根一行）。
 *  - `VELAR_SERVICE_ENDPOINT` / `VELAR_SERVICE_TOKEN`：语言 L3 服务契约由宿主分配并注入
 *    （`packages/desktop/README.md` 的 handshake 一节）。token 是这条回环通道认证的**全部**
 *    ——端点在 loopback 上，机器上任何进程都能连；没有 token 就没有通道，不存在「先起着
 *    等一会儿再要」的中间态。
 *
 * 本模块是进程边界，直接读 `process.env`；Electron 主进程那份 `EnvSchema` 是另一个进程的
 * 变量表（渲染、模型、云），两者刻意不合并——合并出来的联合表会让两个宿主互相要求对方的变量。
 */

/** 数据根环境变量键（与 `DataRootResolver` 同名同义）。 */
const DataRootEnvKey = 'VELAROS_DATA_ROOT'
/** 语言宿主分配的回环端点（`127.0.0.1:<port>`）。 */
const ServiceEndpointEnvKey = 'VELAR_SERVICE_ENDPOINT'
/** 语言宿主为本服务生成的 128 位 token（32 个十六进制字符）。 */
const ServiceTokenEnvKey = 'VELAR_SERVICE_TOKEN'

interface SidecarEnvironment {
  /** 绝对化后的数据根目录。 */
  readonly dataRoot: string
  /** WebSocket 服务端绑定的主机名。 */
  readonly host: string
  /** WebSocket 服务端绑定的端口。 */
  readonly port: number
  /** 每条连接首帧必须出示的 token。 */
  readonly token: string
}

/** 缺席变量的统一具名拒绝：错误里点名变量本身，读日志的人不用去猜是哪一个。 */
function refuseMissingVariable(key: string, purpose: string): never {
  throw new AppError(
    'VALIDATION',
    `sidecar-host 缺少必需环境变量 ${key}（${purpose}）。它没有缺省值：${key} 缺席时任何回落都是在替调用方猜。`,
    undefined,
    { key }
  )
}

/**
 * 解析并校验 sidecar-host 的进程环境。
 *
 * 任何一项不合法都抛 `AppError`；调用方（进程入口）负责写 stderr 并以非零码退出（§2）。
 */
function readSidecarEnvironment(
  env: Readonly<Record<string, string | undefined>>
): SidecarEnvironment {
  const dataRootValue = env[DataRootEnvKey]
  if (!isNonBlankString(dataRootValue))
    refuseMissingVariable(DataRootEnvKey, '数据根目录，由壳的 appDataDirectory() 传入')

  const endpointValue = env[ServiceEndpointEnvKey]
  if (!isNonBlankString(endpointValue))
    refuseMissingVariable(ServiceEndpointEnvKey, '语言宿主分配的回环端点 host:port')

  const tokenValue = env[ServiceTokenEnvKey]
  if (!isNonBlankString(tokenValue))
    refuseMissingVariable(ServiceTokenEnvKey, '语言宿主为本服务生成的连接 token')

  const endpoint = parseServiceEndpoint(endpointValue.trim())
  const dataRoot = dataRootValue.trim()

  return {
    dataRoot: isAbsolute(dataRoot) ? dataRoot : resolve(process.cwd(), dataRoot),
    host: endpoint.host,
    port: endpoint.port,
    token: tokenValue.trim(),
  }
}

/**
 * 拆 `host:port`。
 *
 * 只认「最后一个冒号之后是端口」，因此 IPv6 字面量（`::1:5000`）也能过；端口必须是
 * 1..65535 的整数——0 在这里不是「随便挑一个」而是错误，端口是宿主**分配**给我们的，
 * 我们自己挑一个等于没人能连上。
 */
function parseServiceEndpoint(value: string): { readonly host: string; readonly port: number } {
  const separatorIndex = value.lastIndexOf(':')
  if (separatorIndex <= 0 || separatorIndex === value.length - 1)
    throw new AppError(
      'VALIDATION',
      `${ServiceEndpointEnvKey} 必须形如 host:port，收到 ${value}。`,
      undefined,
      { value }
    )

  const host = value.slice(0, separatorIndex)
  const portText = value.slice(separatorIndex + 1)
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65_535)
    throw new AppError(
      'VALIDATION',
      `${ServiceEndpointEnvKey} 的端口段必须是 1..65535 的整数，收到 ${portText}。`,
      undefined,
      { port: portText }
    )

  return { host, port }
}

export { DataRootEnvKey, readSidecarEnvironment, ServiceEndpointEnvKey, ServiceTokenEnvKey }
export type { SidecarEnvironment }
