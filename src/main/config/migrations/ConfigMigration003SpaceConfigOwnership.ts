import type { ConfigMigration } from './MigrationTypes'

/** 003 —— Project 与 Browser 配置退出 System，按空间责任写入独立顶层域。 */
export const SpaceConfigOwnershipMigration: ConfigMigration = {
  version: 3,
  name: 'space_config_ownership',
  migrate: (store) => {
    const {
      projectDiscovery: legacyDiscovery,
      git: legacyGit,
      browser: legacyBrowser,
      ...system
    } = store.system ?? {}

    return {
      ...store,
      system,
      project: {
        discovery: store.project?.discovery ?? legacyDiscovery,
        git: store.project?.git ?? legacyGit,
      },
      browser: store.browser ?? legacyBrowser ?? {},
    }
  },
}
