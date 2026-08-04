/**
 * 域：`EngineLocalizedText` 的构造/消费原语（`types.ts` 只放形状，行为落这里）。
 *
 * 判决（第四轮 ⑤）：引擎声明里每一句给用户看的话都是「每种语言一份」，因为 `main` 既不许往
 * `renderer` 塞成品单语字符串（`en-US` 界面里混中文），也不许塞 `renderer` 的 i18n 键（那要求消息表
 * 为每个引擎各补一份键 = 新接一个引擎要回头改 renderer）。
 *
 * 于是有两种来源要区分，各给一个原语：
 *  - **Velar 替引擎写的话**（安装引导、确认卡兜底标题）→ 逐语言写全，直接写字面量；
 *  - **引擎/CLI 自己回报的一句话**（`claude` 的 `canUseTool` 标题、`codex` 的命令行原文）→ 那是
 *    引擎的产品词汇，Velar 不代它翻译，两格填同一份（`sameEngineText`）。用它而不是
 *    手写 `{ 'zh-CN': s, 'en-US': s }` 是为了让「这里刻意不翻译」在代码里读得出来。
 *
 * ## 第三种来源：**抛出去的错误**（第五轮 ④）
 * 上面两条只覆盖了「声明面」的文案。真机截图抓到的
 * `Claude Code 执行失败：authentication_failed` 走的是另一条路：方言 `throw new AppError(...)` →
 * 协调器 `ChatRuntimeEvents.error(appError.message)` → 挂到最后一条回复消息上渲染。
 * `AppError.message` 是 `string`，声明面那两个原语在这条路上一点用都没有。
 *
 * 所以这里给第三个原语 `EngineLocalizedAppError`：它是 `AppError` 的子类，多带一份多语正文。
 * 选子类而不是往 `context` 里塞一个约定键，是因为
 *  - 这些错误**不跨序列化**（方言 → 会话服务 → 协调器全在主进程内，`AppError.from` 对既有实例
 *    原样返回），子类因此稳；
 *  - `context` 会跟着 `ChatRuntimeEvents.error` 一起过通道，塞进去就得在协调器再剥一次，
 *    多一处「忘了剥就把内部记录漏给渲染层」的破口。
 *
 * 消费只有一处：协调器按会话的界面语言把它落成一句话（见 `resolveEngineErrorText`）。
 * 不带多语的错误（命令行原文、第三方库抛的）如实按引擎原文透传——那是引擎的话，不是产品的。
 */
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { AppError, type ErrorCode, type ErrorContext } from '@velaros-ai/core/error'

import type { EngineLocalizedText } from './types'

/** 引擎自己回报的一句话：两种语言同一份（Velar 不代引擎翻译它的产品词汇）。 */
export function sameEngineText(text: string): EngineLocalizedText {
  return { 'zh-CN': text, 'en-US': text }
}

/** 多语文案 → 当前界面语言那一格。`Record<AppLocale, string>` 是全量的，因此无需兜底。 */
export function resolveEngineLocalizedText(
  locale: AppLocale,
  text: EngineLocalizedText
): string {
  return text[locale]
}

/**
 * 带多语正文的 `AppError`：引擎链路上**会被渲染成一句话**的失败一律用它抛。
 *
 * `message` 取 `zh-CN` 那一格当兜底诊断（日志、`toJSON`、跨进程序列化后只剩它），用户可见的那份
 * 由 {@link resolveEngineErrorText} 按会话语言取。
 */
export class EngineLocalizedAppError extends AppError {
  constructor(
    code: ErrorCode,
    public readonly localizedMessage: EngineLocalizedText,
    cause?: unknown,
    context: ErrorContext = {}
  ) {
    super(code, localizedMessage['zh-CN'], cause, context)
  }
}

/**
 * 任意错误 → 多语正文。
 *
 * 带多语的（Velar 自己写的那句）按多语；其余按**引擎/CLI 原文**透传（`sameEngineText`）——
 * 那是引擎的产品词汇或第三方库的诊断，Velar 不代它翻译，也不拿自己的一句话把它盖掉。
 */
export function resolveEngineErrorText(error: unknown): EngineLocalizedText {
  if (error instanceof EngineLocalizedAppError) return error.localizedMessage
  return sameEngineText(AppError.getMessage(error))
}

/** 错误 → 当前界面语言那一句（{@link resolveEngineErrorText} 与取格两步的常用组合）。 */
export function resolveEngineErrorMessage(locale: AppLocale, error: unknown): string {
  return resolveEngineLocalizedText(locale, resolveEngineErrorText(error))
}
