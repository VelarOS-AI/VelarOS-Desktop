import { AppError, type ErrorCode } from '../error.js';

import type { LogContext, LogErrorOptions } from './types.js';
export declare class LogError extends AppError {
    readonly scope: string;
    readonly context: LogContext;
    constructor(scope: string, message: string, options?: LogErrorOptions, fallbackCode?: ErrorCode);
}
export declare class LogAssertionError extends LogError {
    constructor(scope: string, message: string, options?: LogErrorOptions);
}
//# sourceMappingURL=errors.d.ts.map