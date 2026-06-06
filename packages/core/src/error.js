/**
 * 统一错误类型
 *
 * 使用方式：
 *   throw new AppError('NETWORK', '请求超时')
 *   throw AppError.from(error, 'IPC')
 */
import { isArray, isBoolean, isNumber, isObject, isPresent, isString } from './typeGuards';
export class AppError extends Error {
    code;
    cause;
    context;
    static [Symbol.hasInstance](value) {
        if (this !== AppError)
            return Function.prototype[Symbol.hasInstance].call(this, value);
        const record = value;
        return (value instanceof Error &&
            value.name === 'AppError' &&
            isString(record.code) &&
            isString(record.message));
    }
    constructor(code, message, cause, context = {}) {
        super(message);
        this.name = 'AppError';
        this.code = code;
        this.cause = cause;
        this.context = context;
    }
    /** 从未知 catch 值构造 AppError */
    static from(err, code = 'UNKNOWN') {
        if (err instanceof AppError)
            return err;
        if (this.isSerializedError(err))
            return new AppError(err.code, err.message, undefined, err.context ?? {});
        const message = this.getMessage(err);
        const resolvedCode = code === 'UNKNOWN' ? (this.getCode(err) ?? code) : code;
        return new AppError(resolvedCode, message, err);
    }
    static getMessage(err) {
        if (this.isSerializedError(err))
            return err.message;
        return this.findMessage(err) ?? this.stringifyUnknown(err);
    }
    /** 序列化为可跨 IPC 传输的纯对象 */
    toJSON() {
        return {
            code: this.code,
            message: this.message,
            context: optionalWhen((!Object.keys(this.context).isEmpty), this.context),
        };
    }
    static fromJSON(obj) {
        return new AppError(obj.code, obj.message, undefined, obj.context ?? {});
    }
    static findMessage(value, depth = 0) {
        if (depth > 5 || !isPresent(value))
            return null;
        if (isString(value))
            return this.normalizeMessage(value);
        if (isNumber(value) || isBoolean(value))
            return String(value);
        if (value instanceof Error)
            return (this.normalizeMessage(value.message) ??
                this.findMessage(value.cause, depth + 1));
        if (isArray(value)) {
            for (const item of value) {
                const message = this.findMessage(item, depth + 1);
                if (message)
                    return message;
            }
            return null;
        }
        if (isObject(value)) {
            const record = value;
            return (this.readStringField(record, 'message') ??
                this.findMessage(record.error, depth + 1) ??
                this.findMessage(record.cause, depth + 1) ??
                this.findMessage(record.lastError, depth + 1) ??
                this.findMessage(record.errors, depth + 1));
        }
        return null;
    }
    static getCode(value, depth = 0) {
        if (depth > 5 || !isPresent(value))
            return null;
        if (this.isSerializedError(value))
            return value.code;
        if (value instanceof AppError)
            return value.code;
        if (value instanceof Error) {
            const error = value;
            return this.normalizeCode(error.code) ?? this.getCode(error.cause, depth + 1);
        }
        if (isArray(value)) {
            for (const item of value) {
                const code = this.getCode(item, depth + 1);
                if (code)
                    return code;
            }
            return null;
        }
        if (!isObject(value))
            return null;
        const record = value;
        const nestedCode = this.getCode(record.error, depth + 1) ??
            this.getCode(record.cause, depth + 1) ??
            this.getCode(record.lastError, depth + 1) ??
            this.getCode(record.errors, depth + 1);
        return nestedCode ?? this.normalizeCode(record.code) ?? this.normalizeCode(record.type);
    }
    static readStringField(record, key) {
        const value = record[key];
        return isString(value) ? this.normalizeMessage(value) : null;
    }
    static normalizeMessage(message) {
        const normalized = message.trim();
        if (!normalized ||
            normalized === '[object Object]' ||
            normalized === 'undefined' ||
            normalized === 'null')
            return null;
        return normalized;
    }
    static normalizeCode(code) {
        if (!isString(code))
            return null;
        const normalized = code.trim();
        if (!normalized || normalized === 'error')
            return null;
        return normalized;
    }
    static stringifyUnknown(value) {
        if (!isPresent(value))
            return String(value);
        if (!isObject(value))
            return String(value);
        try {
            const seen = new WeakSet();
            const json = JSON.stringify(value, (key, nestedValue) => {
                if (this.isSensitiveErrorField(key))
                    return '[redacted]';
                if (isObject(nestedValue)) {
                    if (seen.has(nestedValue))
                        return '[circular]';
                    seen.add(nestedValue);
                }
                return nestedValue;
            });
            return json ? this.truncate(json, 1_000) : Object.prototype.toString.call(value);
        }
        catch {
            // arch-guard:silent-catch-ok 错误字符串化不能依赖日志器，也不能递归抛错。
            return Object.prototype.toString.call(value);
        }
    }
    static isSensitiveErrorField(key) {
        const normalized = key.toLowerCase();
        return (normalized.includes('apikey') ||
            normalized.includes('authorization') ||
            normalized.includes('token') ||
            normalized === 'input' ||
            normalized === 'messages' ||
            normalized === 'requestbodyvalues');
    }
    static truncate(value, maxLength) {
        if (value.length <= maxLength)
            return value;
        return `${value.slice(0, maxLength - 1)}…`;
    }
    static isSerializedError(value) {
        if (!isObject(value) || !isPresent(value))
            return false;
        const record = value;
        return (isString(record.code) &&
            isString(record.message) &&
            (isObject(record.context) || !isPresent(record.context)));
    }
}
//# sourceMappingURL=error.js.map