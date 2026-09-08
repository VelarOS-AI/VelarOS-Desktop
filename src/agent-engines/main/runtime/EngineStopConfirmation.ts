import { EngineLocalizedAppError } from './engineLocalizedText'
import type { EngineLocalizedText } from './types'

/** 原生轮次尚未确认终态；保留 WAL，交给会话恢复确认实际状态。 */
export class EngineRunUnconfirmedError extends EngineLocalizedAppError {
  constructor(cause?: unknown, message: EngineLocalizedText = {
    'zh-CN': '暂时无法确认原生执行状态，请稍后恢复会话。',
    'en-US': 'The native execution state could not be confirmed. Recover the session again later.',
  }) {
    super('EXECUTION_FAILED', message, cause)
  }
}

export class EngineStopUnconfirmedError extends EngineRunUnconfirmedError {
  constructor(cause?: unknown) {
    super(cause, {
      'zh-CN': '无法确认原生引擎已停止。请恢复会话以确认实际状态后继续。',
      'en-US': 'Unable to confirm that the native engine stopped. Recover the session to check its actual state before continuing.',
    })
  }
}

/** 传输结束不能证明原生执行结束；重新连接后读取同一轮的实际状态。 */
export class EngineConnectionLostError extends EngineRunUnconfirmedError {
  constructor(cause?: unknown) {
    super(cause, {
      'zh-CN': '原生引擎连接已断开。请恢复会话以确认执行状态后继续。',
      'en-US': 'The native engine connection was lost. Recover the session to check its execution state before continuing.',
    })
  }
}

export function isEngineRunUnconfirmedError(error: unknown): boolean {
  return error instanceof EngineRunUnconfirmedError
}
