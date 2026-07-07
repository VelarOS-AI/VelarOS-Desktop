/**
 * Stream 终态 runtime kind 注册表。
 * 新增/修改 ChatRuntimeEvent 时须同步：
 * - `packages/core/src/chat-stream/ChatStreamProtocol.ts`
 * - chat stream runtime consumers
 */
export const TERMINAL_STREAM_RUNTIME_STATE_KINDS = [
    'done',
    'aborted',
    'error',
];
/** 表示执行失败/中止、用于抑制重复 error 广播的 runtime kind。 */
export const STREAM_FAILURE_RUNTIME_STATE_KINDS = [
    'error',
    'aborted',
];
/** 契约测试与 bridge exhaustive switch 用的完整 kind 列表。 */
export const ALL_STREAM_RUNTIME_STATE_KINDS = [
    'phase',
    'context-compaction',
    'usage-telemetry',
    'context-usage-estimate',
    'turn-start',
    'turn-end',
    'reconnecting',
    'retrying-turn',
    'done',
    'aborted',
    'error',
    'awaiting-confirmation',
    'awaiting-input',
];
export const ChatRuntimeEvents = {
    phase(teamPhase) {
        return {
            kind: 'phase',
            teamPhase,
        };
    },
    contextCompaction(payload) {
        return {
            kind: 'context-compaction',
            ...payload,
        };
    },
    usageTelemetry(payload) {
        return {
            kind: 'usage-telemetry',
            timestamp: payload.timestamp ?? Date.now(),
            ...payload,
        };
    },
    contextUsageEstimate(payload) {
        return {
            kind: 'context-usage-estimate',
            timestamp: payload.timestamp ?? Date.now(),
            ...payload,
        };
    },
    turnStart(turn) {
        return {
            kind: 'turn-start',
            turn,
        };
    },
    turnEnd(turn) {
        return {
            kind: 'turn-end',
            turn,
        };
    },
    reconnecting(attempt, maxAttempts, message) {
        return {
            kind: 'reconnecting',
            attempt,
            maxAttempts: (toNullable(maxAttempts)),
            message: (toNullable(message)),
        };
    },
    retryingTurn(turn, attempt, maxAttempts, message) {
        return {
            kind: 'retrying-turn',
            turn,
            attempt,
            maxAttempts: (toNullable(maxAttempts)),
            message: (toNullable(message)),
        };
    },
    done(message) {
        return {
            kind: 'done',
            message,
        };
    },
    aborted(message, executionId, code) {
        return {
            kind: 'aborted',
            message,
            executionId,
            code,
        };
    },
    error(message, code, context) {
        return {
            kind: 'error',
            message,
            code,
            context: optionalWhen((!!context && !Object.keys(context).isEmpty), context),
        };
    },
    awaitingConfirmation(executionId, confirmationMessage, userActionCards) {
        return {
            kind: 'awaiting-confirmation',
            executionId,
            confirmationMessage,
            userActionCards,
        };
    },
    awaitingInput(executionId, question) {
        return {
            kind: 'awaiting-input',
            executionId,
            question,
        };
    },
};
//# sourceMappingURL=chatRuntime.js.map
