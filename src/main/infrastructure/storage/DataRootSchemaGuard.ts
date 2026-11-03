import { readFileSync } from 'node:fs'

import { AppError } from '@velaros-ai/velaros/core/error'
import { logRuntime } from '@velaros-ai/velaros/core/logger'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { assessSchemaGeneration, parseSchemaGeneration } from '../../domain/rules/StorageRules'
import type {
  SchemaGenerationAssessment,
  SchemaGenerationReadResult,
} from '../../domain/types/StorageTypes'

interface DataRootSchemaGuardOptions {
  filePath(): string
  version(): string
  readonly supportedGeneration: number
}

/** 启动前检查整个数据根的格式代际，迁移完成后原子落定。 */
interface DataRootSchemaGuardApi {
  /** 检测到损坏或更高代际后，本实例持续阻止写入。 */
  evaluate(): SchemaGenerationAssessment
  /** 只有完成评估且未被阻止时才允许写入。 */
  isWritable(): boolean
  /** 重新检查并提交；检测失败或写入失败会中止启动。 */
  commit(): void
}

class DataRootSchemaGuard implements DataRootSchemaGuardApi {
  private readonly log = logRuntime.tag('DataRootSchemaGuard')
  private assessment?: SchemaGenerationAssessment
  private committed = false

  public constructor(private readonly options: DataRootSchemaGuardOptions) {
    if (!Number.isSafeInteger(options.supportedGeneration) || options.supportedGeneration < 1)
      throw new AppError('VALIDATION', 'Supported data generation must be a positive integer')
  }

  public evaluate(): SchemaGenerationAssessment {
    if (this.assessment?.blocked) return this.assessment
    this.assessment = assessSchemaGeneration(
      this.readGenerationFile(),
      this.options.supportedGeneration
    )
    return this.assessment
  }

  public isWritable(): boolean {
    return Boolean(this.assessment && !this.assessment.blocked)
  }

  public commit(): void {
    if (this.committed) return
    const read = this.readGenerationFile()
    this.assessment = this.assessment?.blocked
      ? this.assessment
      : assessSchemaGeneration(read, this.options.supportedGeneration)
    if (this.assessment.blocked)
      throw new AppError('FORBIDDEN', 'Data root schema generation prevents writes')
    if (read.kind !== 'record' || read.record.generation !== this.options.supportedGeneration) {
      writeJsonFileAtomicallySync(
        this.options.filePath(),
        {
          generation: this.options.supportedGeneration,
          writerVersion: this.options.version(),
        },
        { space: 2, trailingNewline: true }
      )
    }
    this.committed = true
  }

  private readGenerationFile(): SchemaGenerationReadResult {
    try {
      return parseSchemaGeneration(JSON.parse(readFileSync(this.options.filePath(), 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' }
      this.log.warn('data root schema generation unreadable', { error })
      return { kind: 'corrupt' }
    }
  }
}

/** 创建格式检查器，宿主决定当前版本支持的代际与标记位置。 */
export function createDataRootSchemaGuard(
  options: DataRootSchemaGuardOptions
): DataRootSchemaGuardApi {
  return new DataRootSchemaGuard(options)
}
