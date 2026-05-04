import type { ToolProvider } from './providers/ToolProvider'
import type { ToolRegistry } from './ToolRegistry'

class ToolBootstrap {
  private isRegistered = false

  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly toolProviders: ToolProvider[]
  ) {}

  registerDefaults(): void {
    if (this.isRegistered) return

    this.toolProviders.forEach((provider) => {
      this.toolRegistry.registerProvider(provider)
    })
    this.isRegistered = true
    this.toolRegistry.logRegisteredTools()
  }
}

export { ToolBootstrap }
