import { isFunction, isObject, isPresent, isString } from '../typeGuards.js';
export const LEVEL_TO_NUMERIC = {
    trace: 0,
    debug: 1,
    info: 2,
    success: 2,
    warn: 3,
    error: 4,
    fatal: 5,
};
export const LEVEL_TO_CONSOLE_METHOD = {
    trace: 'log',
    debug: 'log',
    info: 'info',
    success: 'info',
    warn: 'warn',
    error: 'error',
    fatal: 'error',
};
export const LEVEL_TO_PREFIX = {
    trace: '[TRC]',
    debug: '[DBG]',
    info: '[INF]',
    success: '[SUC]',
    warn: '[WRN]',
    error: '[ERR]',
    fatal: '[FTL]',
};
const ANSI_RESET = '\u001B[0m';
const ANSI_MUTED = '\u001B[90m';
const LEVEL_TO_ANSI_COLOR = {
    trace: ANSI_MUTED,
    debug: '\u001B[36m',
    info: '\u001B[34m',
    success: '\u001B[32m',
    warn: '\u001B[33m',
    error: '\u001B[31m',
    fatal: '\u001B[35m',
};
export function detectEnvironment() {
    const metaEnv = import.meta.env;
    const mode = isString(metaEnv?.MODE) ? metaEnv.MODE : undefined;
    const nodeEnv = getGlobalProcess()?.env?.NODE_ENV;
    if (mode === 'test' || nodeEnv === 'test')
        return 'test';
    if (mode === 'production' || metaEnv?.PROD || nodeEnv === 'production')
        return 'production';
    return 'development';
}
export function detectPlatform() {
    const processRef = getGlobalProcess();
    const globalRef = globalThis;
    if (processRef?.versions?.electron)
        return processRef.type === 'renderer' ? 'electron-renderer' : 'electron-main';
    if (isPresent(globalRef.window) && isPresent(globalRef.document))
        return 'browser';
    if (isPresent(globalRef.self) && !isPresent(globalRef.window))
        return 'worker';
    if (processRef?.versions?.node)
        return 'node';
    return 'unknown';
}
export function detectLevel(environment) {
    return environment === 'development' ? 'debug' : 'info';
}
export function shouldDispatch(record, transport) {
    if (Object.is(transport.enabled, false))
        return false;
    if (transport.accepts && !transport.accepts(record))
        return false;
    if (record.kind === 'message' && transport.minLevel)
        return LEVEL_TO_NUMERIC[record.level] >= LEVEL_TO_NUMERIC[transport.minLevel];
    return true;
}
export function mergeContext(...parts) {
    return Object.assign({}, ...filterDefined(parts));
}
export function mergeErrorOptions(baseContext, options) {
    return {
        ...options,
        context: mergeContext(baseContext, options.context),
    };
}
export function buildConsolePayload(record) {
    const payload = [record.message];
    if (!record.args.isEmpty) {
        payload.push(...record.args);
    }
    if (isPresent(record.error)) {
        payload.push(record.error);
    }
    if (!Object.keys(record.context).isEmpty) {
        payload.push({ context: record.context });
    }
    return payload;
}
export function formatTimestamp(date) {
    return date.toTimeString().slice(0, 8);
}
export function formatConsoleTag(level, timestamp, scope) {
    return [
        colorizeMuted(formatTimestamp(timestamp)),
        colorizeLevel(level, LEVEL_TO_PREFIX[level]),
        colorizeMuted(`[${scope}]`),
    ].join(' ');
}
function colorizeLevel(level, value) {
    return colorize(value, LEVEL_TO_ANSI_COLOR[level]);
}
function colorizeMuted(value) {
    return colorize(value, ANSI_MUTED);
}
function colorize(value, color) {
    return `${color}${value}${ANSI_RESET}`;
}
export function getGlobalProcess() {
    return globalThis.process;
}
export function isPromiseLike(value) {
    return isObject(value) && isFunction(value.then);
}
export function filterDefined(values) {
    return values.filter((value) => isPresent(value));
}
//# sourceMappingURL=helpers.js.map
