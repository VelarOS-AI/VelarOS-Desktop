import {
  createSystemBundledModDefinition as createPlatformSystemBundledModDefinition,
} from '@velaros-ai/system/composition'


/** Desktop 只持有 Platform System Mod 的装配适配；定义与身份仍由公开包拥有。 */
export { SystemModId } from './identity'

export function createSystemBundledModDefinition() {
  return createPlatformSystemBundledModDefinition()
}
