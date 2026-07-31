/**
 * 域：`EngineLocalizedText` 的两个构造/消费原语（`types.ts` 只放形状，行为落这里）。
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
 */
import type { AppLocale } from '@velaros-ai/core/types'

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
