import { LogAssertionError, LogError } from './errors.js';
import { Logger } from './Logger.js';
import type { GlobalLog, LogContext, LogErrorOptions, LogLevel, LogRuntimeOptions, LogTransport } from './types.js';
type WriteMessageOptions = {
    level: LogLevel;
    scope: string;
    message: string;
    args: unknown[];
    context: LogContext;
    error?: unknown;
};
type WriteEventOptions = {
    scope: string;
    name: string;
    payload: LogContext;
    context: LogContext;
};
export declare class LogRuntime implements GlobalLog {
    private readonly transports;
    private readonly pendingTasks;
    private pausedRecords;
    private isPaused;
    private state;
    constructor(options?: LogRuntimeOptions);
    init(options: boolean | Partial<LogRuntimeOptions>): void;
    configure(options: Partial<LogRuntimeOptions>): void;
    setLevel(level: LogLevel): void;
    pause(): void;
    resume(): void;
    tag(scope: string, context?: LogContext): Logger;
    event(name: string, payload?: LogContext): void;
    addTransport(transport: LogTransport): void;
    tryAddTransport(transport: LogTransport): boolean;
    removeTransport(id: string): boolean;
    hasTransport(id: string): boolean;
    listTransports(): string[];
    flush(): Promise<void>;
    dispose(): Promise<void>;
    createAssertionError(scope: string, message: string, options?: LogErrorOptions): LogAssertionError;
    createFailureError(scope: string, message: string, options?: LogErrorOptions): LogError;
    writeMessage(options: WriteMessageOptions): void;
    writeEvent(options: WriteEventOptions): void;
    private emit;
    private shouldLog;
    private dispatch;
    private writeToConsole;
    private track;
}
export {};
//# sourceMappingURL=runtime.d.ts.map