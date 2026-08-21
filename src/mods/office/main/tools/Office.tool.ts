import { officeTools } from '@velaros-ai/office/tools'

/** Platform 拥有工具实现，Desktop Office Mod 只负责声明和 binding 注册。 */
export const OfficeTools = Object.freeze({ ...officeTools })
