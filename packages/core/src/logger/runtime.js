import { LogAssertionError, LogError } from './errors.js';
import { buildConsolePayload, detectEnvironment, detectLevel, detectPlatform, filterDefined, formatConsoleTag, isPromiseLike, LEVEL_TO_CONSOLE_METHOD, LEVEL_TO_NUMERIC, mergeContext, shouldDispatch, } from './helpers.js';
import { Logger } from './Logger.js';
const INTERNAL_CONSOLE_TRANSPORT_ID = '__console__';
export class LogRuntime {
    transports = new Map();
    pendingTasks = new Set();
    pausedRecords = [];
    isPaused = false;
    state;
    constructor(options = {}) {
        this.state = resolveState(options);
        this.addTransport({
            id: INTERNAL_CONSOLE_TRANSPORT_ID,
            write: (record) => this.writeToConsole(record),
        });
    }
    init(options) {
        if (isBoolean(options)) {
            this.configure({
                environment: options ? 'development' : 'production',
                level: options ? 'debug' : 'info',
            });
            return;
        }
        this.configure(options);
    }
    configure(options) {
        this.state = resolveState({
            ...this.state,
            ...options,
            staticContext: options.staticContext
                ? mergeContext(this.state.staticContext, options.staticContext)
                : this.state.staticContext,
        });
    }
    setLevel(level) {
        this.configure({ level });
    }
    pause() {
        this.isPaused = true;
    }
    resume() {
        if (!this.isPaused)
            return;
        this.isPaused = false;
        const buffered = [...this.pausedRecords];
        this.pausedRecords = [];
        for (const record of buffered) {
            this.dispatch(record);
        }
    }
    tag(scope, context = {}) {
        return new Logger(this, scope, context);
    }
    event(name, payload = {}) {
        this.writeEvent({
            scope: 'App',
            name,
            payload,
            context: {},
        });
    }
    addTransport(transport) {
        if (this.transports.has(transport.id)) {
            throw new LogError('LogRuntime', `Transport already exists: ${transport.id}`);
        }
        this.transports.set(transport.id, transport);
    }
    tryAddTransport(transport) {
        if (this.transports.has(transport.id))
            return false;
        this.transports.set(transport.id, transport);
        return true;
    }
    removeTransport(id) {
        const transport = this.transports.get(id);
        if (!transport)
            return false;
        this.transports.delete(id);
        this.track(transport.dispose?.(), transport.id);
        return true;
    }
    hasTransport(id) {
        return this.transports.has(id);
    }
    listTransports() {
        return Array.from(this.transports.keys());
    }
    async flush() {
        const pending = Array.from(this.pendingTasks);
        if (!pending.isEmpty) {
            await Promise.allSettled(pending);
        }
        const flushTasks = filterDefined(Array.from(this.transports.values(), (transport) => transport.flush?.()));
        if (flushTasks.length) {
            await Promise.allSettled(flushTasks);
        }
    }
    async dispose() {
        await this.flush();
        const disposeTasks = filterDefined(Array.from(this.transports.values(), (transport) => transport.dispose?.()));
        if (disposeTasks.length) {
            await Promise.allSettled(disposeTasks);
        }
    }
    createAssertionError(scope, message, options = {}) {
        return new LogAssertionError(scope, message, options);
    }
    createFailureError(scope, message, options = {}) {
        return new LogError(scope, message, options);
    }
    writeMessage(options) {
        const record = {
            kind: 'message',
            scope: options.scope,
            level: options.level,
            message: options.message,
            args: [...options.args],
            error: options.error,
            timestamp: new Date(),
            environment: this.state.environment,
            platform: this.state.platform,
            appName: this.state.appName,
            serviceName: this.state.serviceName,
            context: mergeContext(this.state.staticContext, options.context),
        };
        this.emit(record);
    }
    writeEvent(options) {
        const record = {
            kind: 'event',
            scope: options.scope,
            name: options.name,
            payload: options.payload,
            timestamp: new Date(),
            environment: this.state.environment,
            platform: this.state.platform,
            appName: this.state.appName,
            serviceName: this.state.serviceName,
            context: mergeContext(this.state.staticContext, options.context),
        };
        this.emit(record);
    }
    emit(record) {
        if (record.kind === 'message' && !this.shouldLog(record.level))
            return;
        if (this.isPaused) {
            this.pausedRecords.push(record);
            return;
        }
        this.dispatch(record);
    }
    shouldLog(level) {
        return LEVEL_TO_NUMERIC[level] >= LEVEL_TO_NUMERIC[this.state.level];
    }
    dispatch(record) {
        for (const transport of this.transports.values()) {
            if (!shouldDispatch(record, transport))
                continue;
            this.track(transport.write(record), transport.id);
        }
    }
    writeToConsole(record) {
        if (!this.state.consoleEnabled || record.kind !== 'message')
            return;
        const method = LEVEL_TO_CONSOLE_METHOD[record.level];
        const tag = formatConsoleTag(record.level, record.timestamp, record.scope);
        const payload = buildConsolePayload(record);
        try {
            console[method](tag, ...payload);
        }
        catch {
            // stdout/stderr 写入失败（EIO/EPIPE，如父进程关闭了管道、终端断开、dev 启动进程退出）
            // 时静默丢弃这条日志：一次控制台写入失败绝不能冒泡成 uncaughtException 把主进程拖崩。
        }
    }
    track(task, transportId = INTERNAL_CONSOLE_TRANSPORT_ID) {
        if (!isPromiseLike(task))
            return;
        const pending = Promise.resolve(task);
        this.pendingTasks.add(pending);
        pending
            .catch((error) => {
            try {
                console.error('[ERR] [LogRuntime] transport failed', { transportId, error });
            }
            catch {
                // 同 writeToConsole：控制台写入失败（EIO/EPIPE）不再向上抛。
            }
        })
            .finally(() => {
            this.pendingTasks.delete(pending);
        });
    }
}
function resolveState(options) {
    const environment = options.environment ?? detectEnvironment();
    return {
        appName: options.appName,
        serviceName: options.serviceName,
        environment,
        platform: options.platform ?? detectPlatform(),
        level: options.level ?? detectLevel(environment),
        consoleEnabled: options.consoleEnabled ?? true,
        staticContext: options.staticContext ? { ...options.staticContext } : {},
    };
}
//# sourceMappingURL=runtime.js.map