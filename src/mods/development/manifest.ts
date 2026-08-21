import {
  createDevelopmentBundledModDefinition as createPlatformDevelopmentBundledModDefinition,
} from '@velaros-ai/development/composition'


/** Desktop 只持有 Platform Development Mod 的装配适配；定义与身份仍由公开包拥有。 */
export { DevelopmentModId } from './identity'

export function createDevelopmentBundledModDefinition() {
  return createPlatformDevelopmentBundledModDefinition()
}
