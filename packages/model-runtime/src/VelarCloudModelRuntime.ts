import { AppError } from '@velaros/core/error'

export interface VelarCloudModelRuntimeBinding {
  readonly baseURL: string
  readonly fetch: typeof fetch
}

class VelarCloudModelRuntime {
  private binding: Nullable<VelarCloudModelRuntimeBinding> = null

  public register(binding: VelarCloudModelRuntimeBinding): void {
    this.binding = {
      baseURL: binding.baseURL.replace(/\/$/u, ''),
      fetch: binding.fetch,
    }
  }

  public require(): VelarCloudModelRuntimeBinding {
    if (!this.binding?.baseURL) {
      throw new AppError('UNAVAILABLE', 'Velar 模型服务尚未连接，请先登录内部账户。')
    }
    return this.binding
  }
}

export const velarCloudModelRuntime = new VelarCloudModelRuntime()
