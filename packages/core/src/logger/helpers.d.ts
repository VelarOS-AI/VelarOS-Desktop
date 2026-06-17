import type { LogContext, LogEnvironment, LogErrorOptions, LogLevel, LogMessageRecord, LogPlatform, LogRecord, LogTransport } from './types.js';
export declare const LEVEL_TO_NUMERIC: Record<LogLevel, number>;
export declare const LEVEL_TO_CONSOLE_METHOD: Record<LogLevel, 'log' | 'info' | 'warn' | 'error'>;
export declare const LEVEL_TO_PREFIX: Record<LogLevel, string>;
export declare function detectEnvironment(): LogEnvironment;
export declare function detectPlatform(): LogPlatform;
export declare function detectLevel(environment: LogEnvironment): LogLevel;
export declare function shouldDispatch(record: LogRecord, transport: LogTransport): boolean;
export declare function mergeContext(...parts: Array<LogContext | undefined>): LogContext;
export declare function mergeErrorOptions(baseContext: LogContext, options: LogErrorOptions): LogErrorOptions;
export declare function buildConsolePayload(record: LogMessageRecord): unknown[];
export declare function formatTimestamp(date: Date): string;
export declare function formatConsoleTag(level: LogLevel, timestamp: Date, scope: string): string;
export declare function getGlobalProcess(): LooseOptional<{
    env?: Record<string, string>;
    versions?: Record<string, string>;
    type?: string;
}>;
export declare function isPromiseLike(value: unknown): value is PromiseLike<void>;
export declare function filterDefined<T>(values: Array<T | undefined>): T[];
//# sourceMappingURL=helpers.d.ts.map
