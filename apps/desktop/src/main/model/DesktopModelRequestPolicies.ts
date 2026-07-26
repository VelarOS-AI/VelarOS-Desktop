import type { ModelRequestPolicy } from '@velaros-ai/model-runtime'

/** Desktop 辅助模型调用的低温短输出策略。 */
export const DesktopUtilityCallRequestPolicy: ModelRequestPolicy = {
  temperature: 0.1,
  topP: 0.8,
  maxOutputTokens: 4096,
}
