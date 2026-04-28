import { MainProcessComposition, type MainProcessServiceBundle } from './MainProcessComposition'

class MainProcessServices {
  private readonly services: MainProcessServiceBundle

  constructor(private readonly composition: MainProcessComposition) {
    this.services = this.composition.createServiceBundle()
  }

  async warmup(): Promise<void> {
    this.services.toolService.warmup()
    await this.services.knowledgeService.warmup()
    await this.services.memoryService.warmup()
  }

  registerHandlers(): void {
    this.services.configService.registerHandlers()
    this.services.chatService.registerHandlers()
    this.services.systemService.registerHandlers()
    this.services.selfIterationService.registerHandlers()
    this.services.knowledgeService.registerHandlers()
    this.services.memoryService.registerHandlers()
    this.services.modelService.registerHandlers()
    this.services.toolService.registerHandlers()
  }

  disposeBrowserSessions(): void {
    this.services.executionRuntime.dispose()
  }

  dispose(): void {
    this.disposeBrowserSessions()
    this.services.selfIterationService.dispose()
    this.services.knowledgeService.close()
    this.services.memoryService.close()
  }
}

export { MainProcessServices }
