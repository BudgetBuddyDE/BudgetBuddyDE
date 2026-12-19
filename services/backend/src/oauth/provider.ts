import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {cimd} from '@better-auth/cimd';
import {fetchClientMetadataResource} from '@better-auth/cimd/node';
import {mcp} from '@better-auth/mcp';
import {mcpScopes} from '@budgetbuddyde/api';
import {APIError, createAuthMiddleware} from 'better-auth/api';
import {jwt} from 'better-auth/plugins';
import type {RequestHandler} from 'express';
import {config} from '../config';
import {db} from '../db';

// The provider reads this twice during a single consent POST. A subsequent
// approval must not reactivate codes or tokens from a revoked connection.
const consentReference = new AsyncLocalStorage<string>();
export const beginAuthorization: RequestHandler = (req, res, next) => {
  if (req.headers['x-api-key'] && req.path.startsWith('/oauth2/')) {
    res.sendStatus(401);
    return;
  }
  consentReference.run(randomUUID(), next);
};

export const defaultScope = createAuthMiddleware(async ctx => {
  if (ctx.path !== '/oauth2/authorize') return;
  const key = ctx.method === 'POST' ? 'body' : 'query';
  const params = ctx[key];
  if (params?.scope === undefined) return {context: {[key]: {...params, scope: 'mcp:tools'}}};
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
      refreshTokenReuseInterval: 0,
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
        if (!referenceId || !user) throw new APIError('UNAUTHORIZED');
        const grant = await db.query.oauthConsent.findFirst({
          where: (fields, {and, eq}) => and(eq(fields.userId, user.id), eq(fields.referenceId, referenceId)),
        });
        if (!grant || !requested.every(scope => grant.scopes.includes(scope))) throw new APIError('UNAUTHORIZED');
        return {connection: referenceId};
      },
    }),
    cimd({fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28'}),
  ] as const;
}
