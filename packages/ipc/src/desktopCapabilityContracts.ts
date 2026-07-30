/**
 * Desktop product surfaces. Kernel treats this value as opaque metadata while
 * capability packages interpret their own injected runtime context.
 */
export type DesktopCapabilityScope = 'system' | 'project' | 'browser' | 'game'
