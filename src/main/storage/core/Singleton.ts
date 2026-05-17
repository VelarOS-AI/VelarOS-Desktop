import { AppError } from '@shared/error'

/**
 * 进程内单例基类。
 *
 * 继承它的 store/service 应该只导出一个实例；如果有人再次 new 同一类型，
 * 构造函数会直接抛错，避免数据库/配置等全局资源出现多个实例。
 */
abstract class Singleton {
  private static readonly instantiatedTypes = new Set<Function>()

  protected constructor() {
    const singletonType = new.target
    if (!singletonType) {
      return
    }

    if (Singleton.instantiatedTypes.has(singletonType)) {
      throw new AppError(
        'VALIDATION',
        `${singletonType.name} is a singleton and has already been instantiated. Import the exported instance instead of calling new ${singletonType.name}().`
      )
    }

    Singleton.instantiatedTypes.add(singletonType)
  }
}

export { Singleton }
