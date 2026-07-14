/**
 * Result<T> — 函数式错误处理
 *
 * 主进程 IPC handler 统一返回 Result，不抛异常穿透边界。
 * 渲染层用 Result.unwrap() 或 Result.match() 消费。
 *
 * 使用方式：
 *   / 主进程
 *   return Result.ok(data)
 *   return Result.fail(new AppError('NETWORK', '超时'))
 *
 *   / 渲染层
 *   const result = await rendererIpc.someDomain.xxx()
 *   Result.match(result, { ok: (data) => ..., fail: (err) => ... })
 */
import { AppError } from './error';
export const Result = {
    ok(data) {
        return { ok: true, data };
    },
    fail(err) {
        const appErr = AppError.from(err);
        return { ok: false, error: appErr.toJSON() };
    },
    /** 成功时取值，失败时抛出 AppError */
    unwrap(result) {
        if (result.ok)
            return result.data;
        throw AppError.fromJSON(result.error);
    },
    /** 分支处理，两个分支都必须有返回值 */
    match(result, handlers) {
        if (result.ok)
            return handlers.ok(result.data);
        return handlers.fail(AppError.fromJSON(result.error));
    },
    /** 包裹 async 函数，自动捕获异常转为 Result */
    async wrap(fn) {
        try {
            return Result.ok(await fn());
        }
        catch (err) {
            return Result.fail(err);
        }
    },
    /** 同步版本，供 sendSync / beforeunload 等必须阻塞完成的路径使用。 */
    wrapSync(fn) {
        try {
            return Result.ok(fn());
        }
        catch (err) {
            return Result.fail(err);
        }
    },
};
//# sourceMappingURL=result.js.map