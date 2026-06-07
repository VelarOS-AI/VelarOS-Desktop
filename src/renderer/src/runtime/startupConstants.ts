const IsDevelopmentStartup = import.meta.env.DEV

export const StartupIntroMinimumMs = IsDevelopmentStartup ? 300 : 900
export const StartupReadyHoldMs = IsDevelopmentStartup ? 80 : 180
export const StartupRevealDurationMs = 320
