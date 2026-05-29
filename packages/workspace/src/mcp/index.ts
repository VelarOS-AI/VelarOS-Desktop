import { type AgentToolDefinition, createAgentTools } from "../agent-tools.js";
import type { WorkspaceKernel } from "../core/workspace.js";
import { schemaToInputSchema } from "../tool-schema.js";

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, any>;
}

export interface McpLikeServer {
  listTools(): McpToolDescriptor[];
  callTool(name: string, args?: any): Promise<any>;
}

/** 将 agent tool 暴露为 MCP 风格 descriptor，供轻量宿主集成。 */
export function createMcpTools(workspace: WorkspaceKernel): McpToolDescriptor[] {
  return createAgentTools(workspace).map(({ name, description, schema }) => ({
    name,
    description,
    inputSchema: schemaToInputSchema(schema),
  }));
}

export function createMcpLikeServer(workspace: WorkspaceKernel): McpLikeServer {
  const tools = new Map<string, AgentToolDefinition>(createAgentTools(workspace).map((tool) => [tool.name, tool]));
  return {
    listTools() {
      return [...tools.values()].map(({ name, description, schema }) => ({
        name,
        description,
        inputSchema: schemaToInputSchema(schema),
      }));
    },
    async callTool(name: string, args?: any): Promise<any> {
      const tool = tools.get(name);
      if (!tool) throw new Error(`未知 MCP workspace 工具：${name}`);
      return tool.execute(args ?? {});
    },
  };
}
