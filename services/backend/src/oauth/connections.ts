import {verifyOAuthQueryParams} from '@better-auth/oauth-provider';
import {oauthClient, oauthConsent, oauthRefreshToken} from '@budgetbuddyde/db/auth';
import {identify, pseudonym} from '@budgetbuddyde/logger/node';
import {and, eq} from 'drizzle-orm';
import {Router, json} from 'express';
import {auth} from '../auth';
import {config} from '../config';
import {db} from '../db';
import {logger} from '../lib/logger';

const authLogger = logger.child({module: 'auth.oauth'});

export function connections() {
  const router = Router();
  router.use(async (req, res, next) => {
    const started = performance.now();
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'GET' && (!req.is('application/json') || req.headers.origin !== config.mcp.webOrigin)) {
      const untrustedOrigin = req.headers.origin !== config.mcp.webOrigin;
      authLogger.warn('OAuth connection request rejected', {
        authStage: untrustedOrigin ? 'origin' : 'payload',
        authMethod: 'cookie',
        authOutcome: 'rejected',
        authReason: untrustedOrigin ? 'untrusted_origin' : 'invalid_payload',
        method: req.method,
        responseCode: 403,
      });
      res.sendStatus(403);
      return;
    }
    const session = await auth.api.getSession({
      headers: new Headers({cookie: req.headers.cookie ?? ''}),
      query: {disableCookieCache: true},
    });
    if (!session) {
      authLogger.warn('OAuth connection request rejected', {
        authStage: 'session',
        authMethod: 'cookie',
        authOutcome: 'rejected',
        authReason: 'invalid_credential',
        method: req.method,
        responseCode: 401,
      });
      res.sendStatus(401);
      return;
    }
    if (req.path === '/preview' && config.auth.redis.url) {
      // Pre-upgrade Redis-only sessions can continue browsing but cannot back an OAuth code.
      const stored = await db.query.session.findFirst({
        where: (s, {eq, and}) => and(eq(s.id, session.session.id), eq(s.userId, session.user.id)),
      });
      if (!stored) {
        authLogger.warn('OAuth connection request rejected', {
          authStage: 'session',
          authMethod: 'cookie',
          authOutcome: 'rejected',
          authReason: 'invalid_credential',
          method: req.method,
          responseCode: 401,
        });
        res.sendStatus(401);
        return;
      }
    }
    identify(pseudonym(session.user.id));
    authLogger.debug('OAuth connection context set', {
      authStage: 'session',
      authMethod: 'cookie',
      authOutcome: 'succeeded',
      method: req.method,
      durationMs: performance.now() - started,
    });
    res.locals.user = session.user;
    next();
  });
  router.use(json({limit: '24kb'}));
  router.post('/preview', async (req, res) => {
    const params = new URLSearchParams(typeof req.body?.query === 'string' ? req.body.query : '');
    const signed = new Set(['sig', 'ba_param', ...params.getAll('ba_param')]);
    const query = new URLSearchParams([...params].filter(([key]) => signed.has(key)));
    const clientId = query.get('client_id');
    const callback = URL.parse(query.get('redirect_uri') ?? '');
    if (!clientId || !callback || !(await verifyOAuthQueryParams(query.toString(), config.auth.secret))) {
      authLogger.warn('OAuth preview rejected', {
        authStage: 'payload',
        authMethod: 'cookie',
        authOutcome: 'rejected',
        authReason: 'invalid_payload',
        method: req.method,
        responseCode: 400,
      });
      res.sendStatus(400);
      return;
    }
    const client = await auth.api.getOAuthClientPublic({
      headers: new Headers({cookie: req.headers.cookie ?? ''}),
      query: {client_id: clientId},
    });
    authLogger.debug('OAuth preview prepared', {
      authStage: 'payload',
      authMethod: 'cookie',
      authOutcome: 'succeeded',
      method: req.method,
      responseCode: 200,
    });
    res.json({
      clientId,
      name: client.client_name ?? clientId,
      email: res.locals.user.email,
      callback: callback.href,
      scopes: query.get('scope')?.split(' ') ?? [],
    });
  });
  router.get('/', async (_req, res) => {
    const rows = await db
      .select({
        id: oauthConsent.id,
        clientId: oauthConsent.clientId,
        name: oauthClient.name,
        scopes: oauthConsent.scopes,
        createdAt: oauthConsent.createdAt,
      })
      .from(oauthConsent)
      .innerJoin(oauthClient, eq(oauthConsent.clientId, oauthClient.clientId))
      .where(eq(oauthConsent.userId, res.locals.user.id));
    res.json(rows);
  });
  router.post('/revoke', async (req, res) => {
    const owner = res.locals.user.id;
    const id = req.body?.id;
    if (typeof id !== 'string') {
      authLogger.warn('OAuth connection revoke rejected', {
        authStage: 'payload',
        authMethod: 'cookie',
        authOutcome: 'rejected',
        authReason: 'invalid_payload',
        method: req.method,
        responseCode: 400,
      });
      res.sendStatus(400);
      return;
    }
    const removed = await db.transaction(async tx => {
      const [grant] = await tx
        .delete(oauthConsent)
        .where(and(eq(oauthConsent.id, id), eq(oauthConsent.userId, owner)))
        .returning();
      if (!grant?.referenceId) return false;
      await tx
        .delete(oauthRefreshToken)
        .where(
          and(
            eq(oauthRefreshToken.userId, owner),
            eq(oauthRefreshToken.clientId, grant.clientId),
            eq(oauthRefreshToken.referenceId, grant.referenceId),
          ),
        );
      return true;
    });
    authLogger.debug('OAuth connection revoked', {
      authStage: 'session',
      authMethod: 'cookie',
      authOutcome: 'succeeded',
      method: req.method,
      responseCode: removed ? 200 : 404,
    });
    res.status(removed ? 200 : 404).json({revoked: removed});
  });
  return router;
}
