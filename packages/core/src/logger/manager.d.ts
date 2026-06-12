import { type Logger } from './Logger.js';
import { type LogRuntime } from './runtime.js';
import type { LogContext } from './types.js';
declare const logRuntime: LogRuntime;
declare const LoggerFactory: {
    create(scope: string, context?: LogContext): Logger;
};
export { LoggerFactory, logRuntime };
//# sourceMappingURL=manager.d.ts.map