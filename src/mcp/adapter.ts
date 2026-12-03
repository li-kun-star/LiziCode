import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ToolRegistry } from "../tools/registry.js";
import type { McpManager } from "./manager.js";

/**
 * Maps MCP tools into the unified LiziCode ToolRegistry so the model never
 * distinguishes built-in tools from MCP tools.
 *
 * Naming: the plain tool name is used when free; on collision the server name
 * is prefixed (`<server>_<tool>`).
 * 将 MCP 工具映射到统一的 LiziCode ToolRegistry，使模型无需区分内置工具与 MCP 工具。
 * 命名：工具名未被占用时直接使用；发生冲突时加上服务器名前缀（`<server>_<tool>`）。
 */
export function registerMcpTools(registry: ToolRegistry, manager: McpManager): number {
  let count = 0;
  for (const client of manager.clientsList()) {
    if (client.status !== "connected") continue;
    for (const tool of manager.toolsOf(client.serverName)) {
      let name = tool.name;
      if (registry.has(name)) name = `${client.serverName}_${name}`;
      if (registry.has(name)) continue; // pathological double collision: skip
      // 病态的二次冲突：跳过

      registry.register(mcpToolToAgentTool(name, client.serverName, tool.name, tool.description, tool.inputSchema, manager));
      count++;
    }
  }
  return count;
}

function mcpToolToAgentTool(
  registeredName: string,
  serverName: string,
  remoteName: string,
  description: string,
  inputSchema: Record<string, unknown>,
  manager: McpManager,
): AgentTool<any> {
  return {
    name: registeredName,
    label: `MCP ${serverName}/${remoteName}`,
    description:
      `${description || `MCP tool ${remoteName} from server "${serverName}"`} ` +
      `(MCP tool provided by server "${serverName}")`,
    parameters: normalizeSchema(inputSchema),
    execute: async (_toolCallId, params) => {
      const result = await manager.callTool(serverName, remoteName, params as Record<string, unknown>);
      return {
        content: [{ type: "text", text: result.text }],
        details: { mcpServer: serverName, mcpTool: remoteName, isError: result.isError },
      };
    },
  };
}

/**
 * MCP tools carry JSON Schema; guarantee a minimal object shape.
 * MCP 工具携带 JSON Schema；保证其具有最基本的 object 形态。
 */
function normalizeSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const base = schema && typeof schema === "object" ? { ...schema } : {};
  if (base.type !== "object") return { type: "object", properties: {}, additionalProperties: true };
  return base;
}
