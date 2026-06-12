import type { LogRuntime } from './runtime.js';
import type { LogContext, LogErrorOptions, ScopedLog } from './types.js';
export declare class Logger implements ScopedLog {
    private readonly runtime;
    readonly scope: string;
    private readonly context;
    constructor(runtime: LogRuntime, scope: string, context?: LogContext);
    public child(scope: string, context?: LogContext): Logger;
    public withContext(context: LogContext): Logger;
    public trace(message: string, ...args: unknown[]): void;
    public debug(message: string, ...args: unknown[]): void;
    public info(message: string, ...args: unknown[]): void;
    public success(message: string, ...args: unknown[]): void;
    public warn(message: string, ...args: unknown[]): void;
    public error(message: string, ...args: unknown[]): void;
    public fatal(message: string, ...args: unknown[]): void;
    public caught(message: string, error: unknown, ...args: unknown[]): void;
    public event(name: string, payload?: LogContext): void;
    public check(condition: unknown, message: string, options?: LogErrorOptions): void;
    public ensure<T>(value: T, message: string, options?: LogErrorOptions): NonNullable<T>;
    public fail(message: string, options?: LogErrorOptions): never;
    private write;
}
export declare class Loggable {
    protected readonly log: ScopedLog;
    constructor(scope?: string, context?: LogContext);
}
//# sourceMappingURL=Logger.d.ts.map