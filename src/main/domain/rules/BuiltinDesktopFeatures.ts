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
    id: 'mcp-server',
    name: 'MCP 服务',
    description: '允许本机 MCP 客户端打开页面、查看或暂停定时任务、调用授权工具。',
    defaultLocale: 'zh-CN',
    translations: {
      'en-US': {
        name: 'MCP Server',
        description:
          'Let authorized local MCP clients open pages, list or pause tasks and run selected tools.',
      },
    },
    pro: false,
  },
] as const
