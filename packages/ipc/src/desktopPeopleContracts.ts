/** 通用身份模板；人员始终保存创建时的独立配置快照。 */
type PersonTemplateId = string

export interface PersonConfiguration {
  readonly instructions: string
  readonly preferences: {
    readonly responseStyle: 'concise' | 'detailed'
    readonly language: 'auto'
  }
  /** 引用已安装的 Feature，不复制其代码或环境。 */
  readonly capabilities: readonly string[]
  /** 可用工具声明仍受本次资源绑定与宿主授权约束。 */
  readonly tools: readonly string[]
}

export interface PersonTemplate {
  readonly id: PersonTemplateId
  readonly version: number
  readonly name: string
  readonly description: string
  readonly categoryPath: readonly string[]
  readonly tags: readonly string[]
  readonly origin: 'system' | 'custom'
  readonly configuration: PersonConfiguration
}

export interface Person {
  readonly id: string
  readonly name: string
  readonly specialty: string
  readonly description: string
  readonly tags: readonly string[]
  readonly templateId: PersonTemplateId
  readonly templateVersion: number
  readonly createdAt: number
  readonly configuration: PersonConfiguration
}

export interface PeopleCatalog {
  readonly templates: readonly PersonTemplate[]
  readonly people: readonly Person[]
}

export interface PersonCreateRequest {
  templateId: PersonTemplateId
  name: string
  extraInstructions?: string
  responseStyle?: PersonConfiguration['preferences']['responseStyle']
  capabilities?: readonly string[]
}

export interface PersonTemplateSaveRequest {
  id: Nullable<string>
  expectedVersion: number
  name: string
  description: string
  categoryPath: string[]
  tags: string[]
  configuration: PersonConfiguration
}

/** 复制创建配置，生成独立人员及空记忆主体；不表示经验复制。 */
export interface PersonCloneRequest {
  sourcePersonId: string
  name: string
}
