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
}

export interface PersonTemplate {
  readonly id: PersonTemplateId
  readonly version: number
  readonly name: string
  readonly description: string
  readonly categoryPath: readonly string[]
  readonly tags: readonly string[]
  readonly origin: 'server' | 'github' | 'local' | 'custom'
  readonly cover?: string
  readonly configuration: PersonConfiguration
}

export type PersonTemplateImportRequest =
  | { readonly source: 'github'; readonly url: string }
  | { readonly source: 'local'; readonly directory: string }
  | {
      readonly source: 'custom'
      readonly name: string
      readonly description: string
      readonly instructions: string
      readonly category?: string
      readonly tags?: readonly string[]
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

export interface PersonTemplateCatalogResponse {
  readonly schemaVersion: 1
  readonly templates: readonly PersonTemplate[]
}

interface PersonOptions {
  name: string
  extraInstructions?: string
  responseStyle?: PersonConfiguration['preferences']['responseStyle']
  capabilities?: readonly string[]
}

export interface PersonCreateRequest extends PersonOptions {
  templateId: PersonTemplateId
}

/** 复制创建配置，生成独立人员及空记忆主体；不表示经验复制。 */
export interface PersonCloneRequest extends PersonOptions {
  sourcePersonId: string
}
