import { AppError, type ErrorContext } from '@velaros/core/error'

/** 渲染进程统一错误类型，默认归类为 Renderer。 */
class RendererAppError extends AppError {
  constructor(message: string, cause?: unknown, context: ErrorContext = {}) {
    super('RENDERER', message, cause, context)
    this.name = 'RendererError'
  }
}

declare global {
  var RendererError: typeof RendererAppError
}

Object.assign(globalThis, {
  RendererError: RendererAppError,
})

export {}
