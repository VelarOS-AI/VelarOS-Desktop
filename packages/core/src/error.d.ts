/**
 * 统一错误类型
 *
 * 使用方式：
 *   throw new AppError('NETWORK', '请求超时')
 *   throw AppError.from(error, 'IPC')
 */
export type ErrorCode = 'UNKNOWN' | 'NETWORK' | 'IPC' | 'PERMISSION' | 'PLATFORM' | 'VALIDATION' | 'NOT_FOUND' | 'TIMEOUT' | 'ASSERTION' | 'INVARIANT' | 'LOG_FAILURE' | 'LOG_ASSERTION' | (string & {});
export type ErrorContext = Record<string, unknown>;
export interface AppErrorOptions {
    code?: ErrorCode;
    cause?: unknown;
    context?: ErrorContext;
}
export declare class AppError extends Error {
    readonly code: ErrorCode;
    readonly cause?: unknown;
    readonly context: ErrorContext;
    public static [Symbol.hasInstance](value: unknown): boolean;
    constructor(code: ErrorCode, message: string, cause?: unknown, context?: ErrorContext);
    /** 从未知 catch 值构造 AppError */
    public static from(err: unknown, code?: ErrorCode): AppError;
    public static getMessage(err: unknown): string;
    /** 序列化为可跨 IPC 传输的纯对象 */
    public toJSON(): SerializedError;
    public static fromJSON(obj: SerializedError): AppError;
    private static findMessage;
    private static getCode;
    private static readStringField;
    private static normalizeMessage;
    private static normalizeCode;
    private static stringifyUnknown;
    private static isSensitiveErrorField;
    private static truncate;
    private static isSerializedError;
}
export interface SerializedError {
    code: ErrorCode;
    message: string;
    context?: ErrorContext;
}
//# sourceMappingURL=error.d.ts.map