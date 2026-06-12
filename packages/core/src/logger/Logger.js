import { mergeContext, mergeErrorOptions } from './helpers.js';
const isPresentValue = (value) => value !== null && value !== undefined;
export class Logger {
    runtime;
    scope;
    context;
    constructor(runtime, scope, context = {}) {
        this.runtime = runtime;
        this.scope = scope;
        this.context = context;
    }
    child(scope, context = {}) {
        return new Logger(this.runtime, this.scope.trim() ? `${this.scope}:${scope}` : scope, mergeContext(this.context, context));
    }
    withContext(context) {
        return new Logger(this.runtime, this.scope, mergeContext(this.context, context));
    }
    trace(message, ...args) {
        this.write('trace', message, args);
    }
    debug(message, ...args) {
        this.write('debug', message, args);
    }
    info(message, ...args) {
        this.write('info', message, args);
    }
    success(message, ...args) {
        this.write('success', message, args);
    }
    warn(message, ...args) {
        this.write('warn', message, args);
    }
    error(message, ...args) {
        this.write('error', message, args);
    }
    fatal(message, ...args) {
        this.write('fatal', message, args);
    }
    caught(message, error, ...args) {
        this.runtime.writeMessage({
            level: 'error',
            scope: this.scope,
            message,
            args,
            context: this.context,
            error,
        });
    }
    event(name, payload = {}) {
        this.runtime.writeEvent({
            scope: this.scope,
            name,
            payload,
            context: this.context,
        });
    }
    check(condition, message, options = {}) {
        if (condition)
            return;
        throw this.runtime.createAssertionError(this.scope, message, mergeErrorOptions(this.context, options));
    }
    ensure(value, message, options = {}) {
        if (isPresentValue(value))
            return value;
        throw this.runtime.createAssertionError(this.scope, message, mergeErrorOptions(this.context, options));
    }
    fail(message, options = {}) {
        throw this.runtime.createFailureError(this.scope, message, mergeErrorOptions(this.context, options));
    }
    write(level, message, args) {
        this.runtime.writeMessage({
            level,
            scope: this.scope,
            message,
            args,
            context: this.context,
        });
    }
}
function createNoopScopedLog(scope) {
    const log = {
        scope,
        child: (childScope) => createNoopScopedLog(scope.trim() ? `${scope}:${childScope}` : childScope),
        withContext: () => log,
        trace: () => { },
        debug: () => { },
        info: () => { },
        success: () => { },
        warn: () => { },
        error: () => { },
        fatal: () => { },
        caught: () => { },
        event: () => { },
        check: (condition, message) => {
            if (!condition)
                throw new Error(message);
        },
        ensure: (value, message) => {
            if (!isPresentValue(value))
                throw new Error(message);
            return value;
        },
        fail: (message) => {
            throw new Error(message);
        },
    };
    return log;
}
export class Loggable {
    log;
    constructor(scope, context = {}) {
        const resolvedScope = scope ?? new.target.name;
        const globalLog = globalThis.Log;
        this.log = globalLog?.tag(resolvedScope, context) ?? createNoopScopedLog(resolvedScope);
    }
}
//# sourceMappingURL=Logger.js.map
