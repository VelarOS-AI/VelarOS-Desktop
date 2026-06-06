import { LogRuntime } from './runtime.js';
const logRuntime = new LogRuntime();
const LoggerFactory = {
    create(scope, context = {}) {
        return logRuntime.tag(scope, context);
    },
};
export { LoggerFactory, logRuntime };
//# sourceMappingURL=manager.js.map