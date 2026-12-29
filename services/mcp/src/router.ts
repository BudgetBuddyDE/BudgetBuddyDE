import express, {Router, type ErrorRequestHandler, type RequestHandler} from 'express';
import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import {api, authenticate, authorizeTool} from './authentication';
import {config} from './config';
import {getRedisClient} from './db/redis';
import {logger} from './lib/logger';

const mcpLogger = logger.child({module: 'mcp'});
const activeServers = new Set<() => Promise<void>>();
let stopping = false;

export async function closeMcpServers(): Promise<void> {
  stopping = true;
  await Promise.allSettled([...activeServers].map(close => close()));
  activeServers.clear();
}

export const validateMcpOrigin: RequestHandler = (req, res, next) => {
  const origin = req.headers.origin;
  if (origin !== undefined && !config.trustedOrigins.includes(origin)) {
    mcpLogger.warn('MCP request origin rejected', {
      authStage: 'origin',
      authMethod: 'none',
      authOutcome: 'rejected',
      authReason: 'untrusted_origin',
      method: req.method,
      responseCode: 403,
    });
    res.status(403).json({error: 'Forbidden origin'});
    return;
  }
  next();
};

export async function createMcpRouter(): Promise<Router> {
  stopping = false;
  const router = Router();
  router.use(validateMcpOrigin);
  if (config.rateLimit.enabled) {
    let store: RedisStore | undefined;
    if (config.redis.url) {
      const client = getRedisClient();
      store = new RedisStore({
        prefix: `rate-limit:${config.service}:mcp:`,
        // Redis replies are checked by the rate-limit store.
        sendCommand: (...args: string[]) => client.call(...(args as [string, ...string[]])) as never,
      });
      await Promise.all([store.incrementScriptSha, store.getScriptSha]);
    }
    router.use(
      rateLimit({
        windowMs: config.rateLimit.windowMs,
        limit: config.rateLimit.limit,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        ...(store ? {store} : {}),
        passOnStoreError: false,
        handler: (req, res) => {
          mcpLogger.warn('MCP request rate limited', {
            authStage: 'rate_limit',
            authMethod: 'none',
            authOutcome: 'rejected',
            authReason: 'rate_limited',
            method: req.method,
            responseCode: 429,
          });
          res.status(429).json({error: 'Too many requests. Please try again later.'});
        },
      }),
    );
  }
  router.use(authenticate, express.json(), authorizeTool);
  router.all('/', async (req, res) => {
    mcpLogger.debug('MCP request accepted', {
      authStage: 'request',
      authMethod: res.locals.authMethod ?? 'none',
      authScheme: res.locals.authScheme ?? 'none',
      authOutcome: 'succeeded',
      method: req.method,
    });
    // Keep the SDK and tool schemas out of health checks and rejected requests.
    const [{McpServer}, {StreamableHTTPServerTransport}, {registerAllTools}] = await Promise.all([
      import('@modelcontextprotocol/sdk/server/mcp.js'),
      import('@modelcontextprotocol/sdk/server/streamableHttp.js'),
      import('./tools'),
    ]);
    if (res.destroyed) return;
    if (stopping) {
      res.status(503).json({error: 'Service unavailable'});
      return;
    }
    const server = new McpServer({name: '@budgetbuddyde/mcp', version: config.version});
    const transport = new StreamableHTTPServerTransport({sessionIdGenerator: undefined});
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= server.close().finally(() => activeServers.delete(close)));
    activeServers.add(close);
    const onClose = () => {
      void close().catch(error =>
        mcpLogger.error('MCP cleanup failed', error instanceof Error ? error : new Error('Unknown cleanup error')),
      );
    };
    req.once('aborted', onClose);
    res.once('close', onClose);
    try {
      registerAllTools(server, {
        api,
        request: {
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          headers: {authorization: 'Bearer mcp_' + res.locals.accessToken, 'content-type': 'application/json'},
          signal: AbortSignal.timeout(30000),
        },
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } finally {
      await close();
      req.off('aborted', onClose);
      res.off('close', onClose);
    }
  });
  router.use((_req, res) => {
    res.status(404).json({error: 'Not Found'});
  });
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error.type === 'entity.too.large') {
      res.status(413).json({error: 'Request body too large'});
    } else if (error.type === 'entity.parse.failed') {
      res.status(400).json({jsonrpc: '2.0', error: {code: -32700, message: 'Parse error'}, id: null});
    } else {
      mcpLogger.error('MCP request failed', error instanceof Error ? error : new Error('Unknown request error'));
      res.status(500).json({error: 'Internal Server Error'});
    }
  };
  router.use(handleError);
  return router;
}
