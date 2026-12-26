import 'dotenv/config';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { ProcuratorDatabase } from '../server/db';
import { McpApprovalService } from '../server/mcpApprovalService';
import { McpAuthService } from '../server/mcpAuthService';
import { createScopedMcpServer } from '../server/mcpServerFactory';
import { createAllMcpTools, createMcpRuntime } from '../server/mcpTools/financeAnalyticsGlobalTools';
import { SecurityService } from '../server/securityService';

function assertLoopbackServerUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  const hn = url.hostname.toLowerCase();
  if (hn !== '127.0.0.1' && hn !== 'localhost' && hn !== '::1' && hn !== '[::1]') {
    throw new Error(`Refusing non-loopback PROCURATOR_SERVER_URL "${url.origin}".`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported protocol "${url.protocol}" for PROCURATOR_SERVER_URL.`);
  }
  return url;
}

async function isHttpServerReachable(serverUrl: URL): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const res = await fetch(new URL('/api/security/status', serverUrl), {
      method: 'GET',
      signal: controller.signal,
    });
    return res.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function startStdioBridge(serverUrl: URL, token: string): Promise<void> {
  const mcpEndpoint = new URL('/api/mcp', serverUrl);
  const stdioTransport = new StdioServerTransport();
  const httpTransport = new StreamableHTTPClientTransport(mcpEndpoint, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  httpTransport.onmessage = (msg: JSONRPCMessage) => {
    const maybeResult = (msg as { result?: { protocolVersion?: string } }).result;
    if (maybeResult && typeof maybeResult.protocolVersion === 'string') {
      httpTransport.setProtocolVersion(maybeResult.protocolVersion);
    }
    void stdioTransport.send(msg).catch((err) => {
      console.error('[Procurator MCP stdio] Failed forwarding to stdout:', err);
    });
  };

  httpTransport.onerror = (err: Error) => {
    console.error('[Procurator MCP stdio] Upstream HTTP transport error:', err.message);
  };

  httpTransport.onclose = () => {
    void stdioTransport.close().catch(() => {});
  };

  stdioTransport.onmessage = (msg: JSONRPCMessage) => {
    void httpTransport.send(msg).catch((err) => {
      console.error('[Procurator MCP stdio] Upstream HTTP send failed:', err);
    });
  };

  stdioTransport.onerror = (err: Error) => {
    console.error('[Procurator MCP stdio] Stdio transport error:', err.message);
  };

  stdioTransport.onclose = () => {
    void httpTransport.terminateSession().catch(() => {}).finally(() => {
      void httpTransport.close().catch(() => {});
    });
  };

  await httpTransport.start();
  await stdioTransport.start();
  console.error(`[Procurator MCP stdio] Connected via loopback bridge to ${mcpEndpoint.href}`);
}

async function startStandaloneStdio(token: string): Promise<void> {
  const store = new ProcuratorDatabase();
  const security = new SecurityService(store);
  const auth = new McpAuthService(store, security);
  const cfg = auth.getServerConfig();
  if (!cfg.enabled) {
    console.error(
      '[Procurator MCP stdio] Denied: MCP integration server is disabled. Enable it in Procurator Settings → AI & Integrations.'
    );
    process.exit(1);
  }

  const client = auth.authenticateBearerToken(token);
  // Fail closed when Application Lock is enabled unless this specific authenticated client has explicit trusted locked-state access.
  if (security.getConfig().appLockEnabled && !client.allowWhileLocked) {
    console.error(
      '[Procurator MCP stdio] Denied: Procurator Application Lock is enabled and this client does not have Trusted Locked-State Access enabled. Unlock Procurator locally or enable locked-state access for this client.'
    );
    process.exit(1);
  }

  const approvals = new McpApprovalService(store, auth, security);
  const rt = createMcpRuntime({ store, auth, approvals });
  const tools = createAllMcpTools(rt);
  const sess = auth.createSession(client.id, 'stdio', `pid:${process.pid}`);

  const server = createScopedMcpServer({
    rt,
    tools,
    client,
    getSessionId: () => sess.id,
    transportKind: 'stdio',
  });

  const transport = new StdioServerTransport();
  transport.onclose = () => {
    auth.revokeSession(sess.id);
  };

  await server.connect(transport);
  console.error(`[Procurator MCP stdio] Connected standalone for client "${client.name}" (session ${sess.id})`);
}

async function main(): Promise<void> {
  const token = (process.env.PROCURATOR_MCP_TOKEN || '').trim();
  if (!token) {
    console.error('[Procurator MCP stdio] Missing required PROCURATOR_MCP_TOKEN environment variable.');
    process.exit(1);
  }

  const rawServerUrl =
    (process.env.PROCURATOR_SERVER_URL || '').trim() ||
    `http://127.0.0.1:${process.env.PORT || 3000}`;
  const serverUrl = assertLoopbackServerUrl(rawServerUrl);

  const reachable = await isHttpServerReachable(serverUrl);
  if (reachable) {
    await startStdioBridge(serverUrl, token);
  } else {
    await startStandaloneStdio(token);
  }
}

main().catch((err) => {
  console.error('[Procurator MCP stdio] Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
