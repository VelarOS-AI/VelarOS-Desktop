/** 通用身份模板；成员配置独立保存，编辑不改变身份。 */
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

interface TemplateDetails {
  readonly id: PersonTemplateId
  readonly version: number
  readonly name: string
  readonly description: string
  readonly categoryPath: readonly string[]
  readonly tags: readonly string[]
  readonly configuration: PersonConfiguration
}

type ServerPersonTemplate = TemplateDetails & {
  readonly origin: 'server'
  readonly cover?: never
  readonly suggestedName: string
  readonly portrait?: string
}

export type PersonTemplate =
  | ServerPersonTemplate
  | (TemplateDetails & {
      readonly origin: 'github' | 'local' | 'custom'
      readonly cover?: string
      readonly githubSource?: {
        readonly repository: string
        readonly commit: string
        readonly path: string
      }
      readonly skillSummaries?: readonly string[]
      /** GitHub 所有者头像的本地图片数据。 */
      readonly portrait?: string
    })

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
  readonly portrait?: number | string
  readonly specialty: string
  readonly description: string
  readonly tags: readonly string[]
  readonly templateId: PersonTemplateId
  readonly templateVersion: number
  readonly createdAt: number
  /** 未编辑过的成员按版本 0 处理。 */
  readonly revision?: number
  readonly configuration: PersonConfiguration
}

export interface PersonTemplateCatalogResponse {
  readonly schemaVersion: 3
  readonly templates: readonly ServerPersonTemplate[]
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

/** 复制当前配置，生成独立人员及空记忆主体；不表示经验复制。 */
export interface PersonCloneRequest extends PersonOptions {
  sourcePersonId: string
}

export interface PersonDeleteRequest {
  personId: string
  expectedRevision: number
}

export interface PersonUpdateRequest extends PersonDeleteRequest {
  name: string
  instructions: string
  responseStyle: PersonConfiguration['preferences']['responseStyle']
  capabilities: readonly string[]
}
