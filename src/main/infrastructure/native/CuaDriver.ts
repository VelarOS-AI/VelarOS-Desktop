import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { CuaDriver, CuaResult } from '../../domain/types/CuaTypes'

/** 每次任务首次获准后按需连接。每个进程的默认会话隔离像素帧和控件身份。 */
export function createCuaDriver(command: string): CuaDriver {
  const client = new Client({ name: 'velaros-desktop', version: '1' })
  const transport = new StdioClientTransport({
    command,
    args: ['mcp', '--direct'],
    stderr: 'ignore',
    maxBufferSize: 32 * 1024 * 1024,
    env: {
      DO_NOT_TRACK: '1',
      CUA_DRIVER_RS_TELEMETRY_ENABLED: 'false',
      CUA_DRIVER_RS_NO_OVERLAY: '1',
      CUA_DRIVER_DISABLE_RUN_SCRIPT: '1',
      CUA_DRIVER_ALLOW_BRIEF_FOREGROUND: '0',
      ...Object.fromEntries(
        ['DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'LANG'].flatMap(
          (key) => (process.env[key] ? [[key, process.env[key]]] : [])
        )
      ),
    },
  })
  let ready: Promise<void> | undefined
  let ending: Promise<void> | undefined
  const close = (): Promise<void> => {
    ending ??= client.close().catch((error) => {
      Log.tag('CuaDriver').caught('关闭 Cua 连接失败', error)
      return transport.close()
    })
    return ending
  }
  const connect = async (signal: AbortSignal): Promise<void> => {
    await client.connect(transport, { signal, timeout: 15000 })
    const { tools } = await client.listTools({}, { signal, timeout: 10000 })
    if (!tools.some((tool) => tool.name === 'get_window_state'))
      throw new AppError('UNAVAILABLE', 'Cua Driver does not expose get_window_state.')
  }
  return {
    close,
    async call(name, input, signal) {
      signal.throwIfAborted()
      if (ending) throw new AppError('CLOSED', 'Cua Driver closed. Start a new task.')
      let result
      try {
        ready ??= connect(signal)
        await ready
        signal.throwIfAborted()
        result = CallToolResultSchema.parse(
          await client.callTool({ name, arguments: input }, undefined, { signal, timeout: 30000 })
        )
      } catch (error) {
        // 超时和异常时不重放操作，也不复用状态未知的连接。
        await close()
        throw new AppError('UNAVAILABLE', 'Cua Driver: ' + AppError.getMessage(error), error)
      }
      const images: CuaResult['images'] = []
      const text: string[] = []
      for (const part of result.content) {
        if (part.type === 'image') images.push({ mediaType: part.mimeType, data: part.data })
        if (part.type === 'text') text.push(part.text)
      }
      const data = result.structuredContent ?? { text: text.join('\n') }
      if (result.isError) {
        const detail = isString(data.error_code) ? data.error_code : text.join(' ').slice(0, 500)
        throw new AppError('UNAVAILABLE', 'Cua Driver ' + name + ' failed. ' + detail)
      }
      return { data, images }
    },
  }
}
