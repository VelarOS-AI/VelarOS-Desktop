import type { SkillInstallRequest } from '@velaros-ai/velaros/skills/contracts'

/** 一次可取消的用户安装；目录来自本机文件选择器。 */
export interface DesktopSkillInstallRequest extends SkillInstallRequest {
  requestId: string
}

/** 名称锁定安装身份，授权只能来自该包已声明的能力。 */
export interface DesktopSkillConfigureRequest {
  name: string
  enabled: boolean
  grants: readonly string[]
}
