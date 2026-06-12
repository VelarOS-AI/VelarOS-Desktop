import { type LogAssertionError, type LogError } from './errors.js';
import { type Logger } from './Logger.js';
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
    public init(options: boolean | Partial<LogRuntimeOptions>): void;
    public configure(options: Partial<LogRuntimeOptions>): void;
    public setLevel(level: LogLevel): void;
    public pause(): void;
    public resume(): void;
    public tag(scope: string, context?: LogContext): Logger;
    public event(name: string, payload?: LogContext): void;
    public addTransport(transport: LogTransport): void;
    public tryAddTransport(transport: LogTransport): boolean;
    public removeTransport(id: string): boolean;
    public hasTransport(id: string): boolean;
    public listTransports(): string[];
    public flush(): Promise<void>;
    public dispose(): Promise<void>;
    public createAssertionError(scope: string, message: string, options?: LogErrorOptions): LogAssertionError;
    public createFailureError(scope: string, message: string, options?: LogErrorOptions): LogError;
    public writeMessage(options: WriteMessageOptions): void;
    public writeEvent(options: WriteEventOptions): void;
    private emit;
    private shouldLog;
    private dispatch;
    private writeToConsole;
    private track;
}
export {};
//# sourceMappingURL=runtime.d.ts.map