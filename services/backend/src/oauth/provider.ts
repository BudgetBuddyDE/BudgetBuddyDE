import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {cimd} from '@better-auth/cimd';
import {fetchClientMetadataResource} from '@better-auth/cimd/node';
import {mcp} from '@better-auth/mcp';
import {mcpScopes} from '@budgetbuddyde/api';
import {identify, pseudonym} from '@budgetbuddyde/logger/node';
import {APIError, createAuthMiddleware} from 'better-auth/api';
import {jwt} from 'better-auth/plugins';
import type {RequestHandler} from 'express';
import {config} from '../config';
import {db} from '../db';
import {logger} from '../lib/logger';

const authLogger = logger.child({module: 'auth.oauth'});
// The provider reads this twice during a single consent POST. A subsequent
// approval must not reactivate codes or tokens from a revoked connection.
const consentReference = new AsyncLocalStorage<string>();
export const beginAuthorization: RequestHandler = (req, res, next) => {
  if (req.headers['x-api-key'] && req.path.startsWith('/oauth2/')) {
    authLogger.warn('OAuth authorization rejected', {
      authStage: 'credential',
      authMethod: 'api-key',
      authOutcome: 'rejected',
      authReason: 'api_key_not_allowed',
      method: req.method,
      responseCode: 401,
    });
    res.sendStatus(401);
    return;
  }
  consentReference.run(randomUUID(), next);
};

export const defaultScope = createAuthMiddleware(async ctx => {
  if (ctx.path !== '/oauth2/authorize') return;
  const key = ctx.method === 'POST' ? 'body' : 'query';
  const params = ctx[key];
  if (params?.scope === undefined) {
    authLogger.debug('Default OAuth scope applied', {
      authStage: 'scope',
      authMethod: 'oauth',
      authOutcome: 'succeeded',
      scopes: 'mcp:tools',
      method: ctx.method,
    });
    return {context: {[key]: {...params, scope: 'mcp:tools'}}};
  }
  return;
});

export function oauthPlugins() {
  const {resource, webOrigin} = config.mcp;
  const scopes = [...mcpScopes];
  const consentPage = webOrigin + '/oauth/consent';
  return [
    jwt({disableSettingJwtHeader: true}),
    mcp({
      resource,
      loginPage: webOrigin + '/sign-in',
      consentPage,
      resources: [{identifier: resource, name: 'BudgetBuddyDE MCP', allowedScopes: scopes}],
      resourceSeedMode: 'merge',
      scopes,
      grantTypes: ['authorization_code', 'refresh_token'],
      clientRegistrationDefaultScopes: ['mcp:tools'],
      clientRegistrationAllowedScopes: scopes.slice(1),
      accessTokenExpiresIn: 900,
      // ChatGPT retries and parallelizes refreshes; overlap prevents family revocation.
      refreshTokenReuseInterval: 30,
      clientPrivileges: () => false,
      resourcePrivileges: () => false,
      postLogin: {
        page: consentPage,
        shouldRedirect: () => false,
        consentReferenceId: () => {
          const id = consentReference.getStore();
          if (!id) throw new APIError('UNAUTHORIZED');
          return id;
        },
      },
      async customAccessTokenClaims({referenceId, user, scopes: requested}) {
        if (!referenceId || !user) {
          authLogger.warn('OAuth access token claims rejected', {
            authStage: 'grant',
            authMethod: 'oauth',
            authOutcome: 'rejected',
            authReason: 'invalid_permission',
            responseCode: 401,
          });
          throw new APIError('UNAUTHORIZED');
        }
        identify(pseudonym(user.id));
        const grant = await db.query.oauthConsent.findFirst({
          where: (fields, {and, eq}) => and(eq(fields.userId, user.id), eq(fields.referenceId, referenceId)),
        });
        if (!grant || !requested.every(scope => grant.scopes.includes(scope))) {
          authLogger.warn('OAuth access token claims rejected', {
            authStage: 'grant',
            authMethod: 'oauth',
            authOutcome: 'rejected',
            authReason: 'grant_inactive',
            scopeCount: requested.length,
            responseCode: 401,
          });
          throw new APIError('UNAUTHORIZED');
        }
        authLogger.debug('OAuth access token claims issued', {
          authStage: 'sign',
          authMethod: 'oauth',
          authOutcome: 'succeeded',
          scopeCount: requested.length,
          scopes: requested.join(' '),
        });
        return {connection: referenceId};
      },
    }),
    cimd({fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28'}),
  ] as const;
}
