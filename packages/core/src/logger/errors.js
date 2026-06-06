import { AppError } from '../error.js';
export class LogError extends AppError {
    scope;
    context;
    constructor(scope, message, options = {}, fallbackCode = 'LOG_FAILURE') {
        super(options.code ?? fallbackCode, `[${scope}] ${message}`, options.cause, options.context ?? {});
        this.name = 'LogError';
        this.scope = scope;
        this.context = options.context ?? {};
    }
}
export class LogAssertionError extends LogError {
    constructor(scope, message, options = {}) {
        super(scope, message, options, 'LOG_ASSERTION');
        this.name = 'LogAssertionError';
    }
}
//# sourceMappingURL=errors.js.map