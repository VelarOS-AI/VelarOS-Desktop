/** 定时任务无头执行 session 的统一命名空间；主进程和 renderer 都从这里识别来源。 */
export const ScheduledTaskSessionPrefix = 'scheduled-task:';
export function isScheduledTaskSessionId(sessionId) {
    return sessionId.startsWith(ScheduledTaskSessionPrefix);
}
//# sourceMappingURL=scheduledTask.js.map
