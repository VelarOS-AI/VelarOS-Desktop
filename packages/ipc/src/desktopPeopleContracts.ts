/** 内部人物模板与创建后只读的人员身份快照。 */
export type PersonTemplateId = 'product' | 'engineering' | 'design' | 'quality' | 'research'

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
  readonly configuration: PersonConfiguration
}

export interface Person {
  readonly id: string
  readonly name: string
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
}
