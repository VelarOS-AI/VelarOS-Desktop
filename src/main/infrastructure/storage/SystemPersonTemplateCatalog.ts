// 随应用发布的 Markdown 简历目录；正文只在招募时复制到独立人员配置。
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { PersonTemplate } from '@velaros/ipc'
import { load } from 'js-yaml'

import { userFacingError } from '@shared/UserFacingError'

import {
  createPersonConfigurationSnapshot,
  SystemPersonTemplateDocumentSchema,
} from '../../domain/rules/PeopleRules'

export class SystemPersonTemplateCatalog {
  public constructor(private readonly directory: string) {}

  public async list(): Promise<readonly PersonTemplate[]> {
    try {
      const entries = (await readdir(this.directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
        .sort((left, right) => left.name.localeCompare(right.name))
      const templates = await Promise.all(
        entries.map(async (entry) =>
          parseTemplate(await readFile(join(this.directory, entry.name), 'utf8'))
        )
      )
      if (
        !templates.length ||
        new Set(templates.map((template) => template.id)).size !== templates.length
      )
        throw userFacingError(
          'STORAGE_READ_FAILED',
          'System profiles must be nonempty and unique.',
          {
            key: 'errors.people.systemCatalogInvalid',
          }
        )
      return Object.freeze(templates)
    } catch (cause) {
      throw userFacingError(
        'STORAGE_READ_FAILED',
        'Failed to load the bundled Markdown profiles.',
        {
          key: 'errors.people.systemCatalogInvalid',
        },
        { cause }
      )
    }
  }
}

function parseTemplate(source: string): PersonTemplate {
  const sections = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]+)$/u.exec(source.trim())
  const { metadata, instructions } = SystemPersonTemplateDocumentSchema.parse({
    metadata: sections ? load(sections[1]) : null,
    instructions: sections?.[2].replace(/^\s*<!--[\s\S]*?-->\s*/u, '').trim(),
  })
  const { tools, ...template } = metadata
  return Object.freeze({
    ...template,
    origin: 'system',
    categoryPath: Object.freeze([...template.categoryPath]),
    tags: Object.freeze([...template.tags]),
    configuration: createPersonConfigurationSnapshot({
      instructions,
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
      tools,
    }),
  })
}
