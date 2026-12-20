import { McpServer, fromJsonSchema } from '@modelcontextprotocol/server';
import {
  MCP_INSTRUCTIONS,
  riscontroMcpTools,
  type RiscontroMcpOptions,
  type RiscontroMcpSource,
} from './tools.js';

export {
  MCP_REQUEST_BYTES,
  MCP_RESULT_BYTES,
  type RiscontroMcpContext,
  type RiscontroMcpOptions,
  type RiscontroMcpSource,
} from './tools.js';

/** Node-only SDK adapter. The Worker uses the shared tool contracts directly. */
export function createRiscontroMcpServer(
  source: RiscontroMcpSource,
  options: RiscontroMcpOptions = {},
): McpServer {
  const server = new McpServer(
    { name: 'riscontro', version: options.version ?? '1.0.0' },
    { capabilities: { tools: {} }, maxToolInputElements: 32, instructions: MCP_INSTRUCTIONS },
  );
  for (const entry of riscontroMcpTools) {
    const { name, inputSchema, ...metadata } = entry.definition();
    server.registerTool(
      name,
      {
        ...metadata,
        // These fixed schemas are emitted as draft-07. Zod and the SDK disagree
        // on the type of newer-draft vocabulary metadata that we never emit.
        inputSchema: fromJsonSchema<Record<string, unknown>>(
          inputSchema as Parameters<typeof fromJsonSchema>[0],
        ),
      },
      (input) => entry.call(source, input),
    );
  }
  return server;
}
