import { type Logger } from './Logger'
import { LogRuntime } from './runtime'
import type { LogContext } from './types'

const logRuntime = new LogRuntime()

const LoggerFactory = {
  create(scope: string, context: LogContext = {}): Logger {
    return logRuntime.tag(scope, context)
  },
}

export { LoggerFactory,logRuntime }
