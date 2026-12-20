import {
  serveStdio,
  StdioServerTransport,
  type StdioServerHandle,
} from '@modelcontextprotocol/server/stdio';
import {
  createRiscontroMcpServer,
  MCP_REQUEST_BYTES,
  type RiscontroMcpOptions,
  type RiscontroMcpSource,
} from './server.js';

/** Node-only entrypoint. Stdout belongs exclusively to the MCP protocol. */
export function startRiscontroMcpStdio(
  source: RiscontroMcpSource,
  options: RiscontroMcpOptions & { onClose?: () => void } = {},
): StdioServerHandle {
  let closed = false;
  const closeResources = () => {
    if (closed) return;
    closed = true;
    options.onClose?.();
  };
  const transport = new StdioServerTransport(process.stdin, process.stdout, {
    maxBufferSize: MCP_REQUEST_BYTES,
  });
  // Observe transport EOF, not server/discover probe instances that the SDK
  // can discard while negotiating protocol versions.
  const closeTransport = transport.close.bind(transport);
  transport.close = async () => {
    try {
      await closeTransport();
    } finally {
      closeResources();
    }
  };
  return serveStdio(() => createRiscontroMcpServer(source, options), {
    transport,
    maxSubscriptions: 0,
    // Never print provider/configuration payloads or corrupt protocol stdout.
    onerror: () => {
      process.stderr.write('Riscontro MCP protocol error.\n');
    },
  });
}
