import { type AgentToolDefinition,createAgentTools } from "../agent-tools.js";
import type { WorkspaceKernel } from "../core/workspace.js";

export interface McpToolDescriptor {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpLikeServer {
  listTools(): McpToolDescriptor[];
  callTool(name: string, args?: unknown): Promise<unknown>;
}

export function createMcpTools(workspace: WorkspaceKernel): McpToolDescriptor[] {
  return createAgentTools(workspace).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

export function createMcpLikeServer(workspace: WorkspaceKernel): McpLikeServer {
  const tools = new Map<string, AgentToolDefinition>(createAgentTools(workspace).map((tool) => [tool.name, tool]));
  return {
    listTools() {
      return [...tools.values()].map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
    },
    async callTool(name: string, args?: unknown): Promise<unknown> {
      const tool = tools.get(name);
      if (!tool) throw new Error(`Unknown MCP workspace tool: ${name}`);
      return tool.execute(args ?? {});
    },
  };
}
