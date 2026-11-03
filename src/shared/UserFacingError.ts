import {
  isEmpty,
  isNonBlankString,
  isNumber,
  isPlainObject,
  isString,
} from '@velaros-ai/velaros/core'
import type { ErrorCode, ErrorContext, SerializedError } from '@velaros-ai/velaros/core/error'
import { AppError } from '@velaros-ai/velaros/core/error'

/**
 * 域：**主进程错误的「用户可见文案」通道**。
 *
 * ## 为什么需要这一层
 * `AppError.message` 同时被两个矛盾的需求占用：日志要**稳定可搜索**（所以不该翻译），
 * UI 要**本地化**（所以必须翻译）。一个字段扛两件事，必然有一边输——本仓输的是 UI：
 * 主进程里大量中文技术文案经 `Result` 直穿到渲染层，英文界面用户看到中英混排。
 *
 * 解法不是把 message 翻译掉（那会毁掉日志的可搜索性），而是**再开一个字段**：
 * message 保持技术文本只进日志，用户看到的那句话由渲染层按 i18n key 现场翻译。
 *
 * ## 载体为什么是 `context` 而不是 AppError 的新字段
 * `AppError` 住在上游包 `@velaros-ai/velaros/core`，改它要跨仓发版；而 `context` 本来就随
 * `toJSON()` 原样过 IPC（`Result.fail` → `SerializedError.context` → `Result.match`），
 * 是现成的、零上游改动的结构化通道。约定一个保留键即可。
 *
 * ## 使用方式
 * 主进程（会经 IPC 回到渲染层、且用户真的要读懂的错误）：
 * ```ts
 * throw userFacingError('VALIDATION', `会话 ${sessionId} 不在本对话组内。`, {
 *   key: 'errors.peer.outsideFolder',
 *   params: { sessionId },
 * })
 * ```
 * 渲染层：用 `translateAppErrorMessage(locale, error)` 取显示文案——命中 key 就翻译，
 * 没有 key（或 key 在目录里查不到）就照旧回落 `error.message`，**不会比现状更差**。
 *
 * ## 边界：什么**不**该走这条通道
 *  - 只进日志 / 只有开发者会看到的错误（IPC 形状校验、不变量断言）——保持中文技术文本即可；
 *  - 主窗口存在**之前**的启动失败（原生对话框）——渲染层还不存在，翻译不了，
 *    那条路走 `src/main/domain/rules/StartupDialogCopy.ts` 的主进程双语表。
 */

/** `AppError.context` 里承载用户可见文案的保留键。 */
const UserFacingErrorContextKey = 'userMessage'

/** 用户可见文案的结构化描述：i18n key + 插值参数。 */
interface UserFacingErrorMessage {
  /** 渲染层 `MessageKey` 的点路径；查不到时调用方回落 `error.message`。 */
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/**
 * 构造一条**带用户可见文案**的 AppError。
 *
 * `logMessage` 照旧是技术文本（中文、可搜索、进日志）；`userMessage` 是渲染层要翻译的那句。
 * 两者都要写：前者给排障的人，后者给用户。
 */
export function userFacingError(
  code: ErrorCode,
  logMessage: string,
  userMessage: UserFacingErrorMessage,
  options: { readonly cause?: unknown; readonly context?: ErrorContext } = {}
): AppError {
  return new AppError(code, logMessage, options.cause, {
    ...options.context,
    [UserFacingErrorContextKey]: normalizeUserFacingMessage(userMessage),
  })
}

/**
 * 从跨进程回来的错误里读出用户可见文案；没有则回 null（调用方回落 `message`）。
 *
 * 输入刻意放宽到 `unknown`：渲染层拿到的可能是 `SerializedError`（`result.error`）、
 * 也可能是 `AppError`（`Result.match` / `Result.unwrap` 之后），两种形态共用这一个读取口。
 */
export function readUserFacingErrorMessage(error: unknown): Nullable<UserFacingErrorMessage> {
  const context = readErrorContext(error)
  if (!context) return null

  const candidate = context[UserFacingErrorContextKey]
  if (!isPlainObject(candidate)) return null
  if (!isNonBlankString(candidate.key)) return null

  const params = candidate.params

  return {
    key: candidate.key,
    params: isPlainObject(params) ? sanitizeParams(params) : undefined,
  }
}

function readErrorContext(error: unknown): Nullable<ErrorContext> {
  if (error instanceof AppError) return error.context
  if (!isPlainObject(error)) return null

  const context = (error as Partial<SerializedError>).context

  return isPlainObject(context) ? context : null
}

/**
 * 参数只留 string / number。
 *
 * 结构化克隆过 IPC 后什么都可能在里面，而插值最终是 `String(value)`——放任对象过去只会
 * 在界面上印出 `[object Object]`，不如在边界上直接丢掉。
 */
function sanitizeParams(params: object): Record<string, string | number> | undefined {
  const sanitized: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(params)) {
    if (isString(value) || isNumber(value)) sanitized[name] = value
  }

  return !isEmpty(Object.keys(sanitized)) ? sanitized : undefined
}

function normalizeUserFacingMessage(message: UserFacingErrorMessage): UserFacingErrorMessage {
  return message.params ? { key: message.key, params: { ...message.params } } : { key: message.key }
}
