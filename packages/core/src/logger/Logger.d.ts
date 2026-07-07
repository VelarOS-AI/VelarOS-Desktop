import type { LogRuntime } from './runtime.js';
import type { LogContext, LogErrorOptions, ScopedLog } from './types.js';
export declare class Logger implements ScopedLog {
    private readonly runtime;
    readonly scope: string;
    private readonly context;
    constructor(runtime: LogRuntime, scope: string, context?: LogContext);
    child(scope: string, context?: LogContext): Logger;
    withContext(context: LogContext): Logger;
    trace(message: string, ...args: unknown[]): void;
    debug(message: string, ...args: unknown[]): void;
    info(message: string, ...args: unknown[]): void;
    success(message: string, ...args: unknown[]): void;
    warn(message: string, ...args: unknown[]): void;
    error(message: string, ...args: unknown[]): void;
    fatal(message: string, ...args: unknown[]): void;
    caught(message: string, error: unknown, ...args: unknown[]): void;
    event(name: string, payload?: LogContext): void;
    check(condition: unknown, message: string, options?: LogErrorOptions): void;
    ensure<T>(value: T, message: string, options?: LogErrorOptions): NonNullable<T>;
    fail(message: string, options?: LogErrorOptions): never;
    private write;
}
export declare class Loggable {
    protected readonly log: ScopedLog;
    constructor(scope?: string, context?: LogContext);
}
//# sourceMappingURL=Logger.d.ts.map