/** 由宿主随包提供的产品入口。运行资源随发行物提供，用户开关只控制激活。 */
export const BuiltinDesktopFeatures = [
  {
    id: 'scheduled-tasks',
    name: '定时任务',
    description: '管理计划与运行历史，按时执行任务。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'Scheduled tasks',
        description: 'Schedule tasks and review their run history.',
      },
    },
    pro: true,
  },
  {
    id: 'people',
    name: '人才库',
    description: '管理成员，从人才库选择人员加入工作。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'People',
        description: 'Manage members and choose people from your talent pool to join a project.',
      },
    },
    pro: true,
  },
  {
    id: 'memory',
    name: '长期记忆',
    description: '在已授权的用户、成员或项目范围内管理记忆。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'Long-term memory',
        description: 'Manage memories for an authorized user, member, or project.',
      },
    },
    pro: true,
  },
  {
    id: 'open-api',
    name: '开放 API',
    description: '授权本机应用调用已启用的桌面能力。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'Open API',
        description: 'Allow local applications to call desktop capabilities you have enabled.',
      },
    },
    pro: false,
  },
] as const
