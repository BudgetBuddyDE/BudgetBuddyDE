import {createMcpProtectedRequestHandler} from '@better-auth/mcp';
import {config} from './config';

export const validate = createMcpProtectedRequestHandler(
  {
    issuer: config.issuer,
    audience: config.resource,
    jwksUrl: config.backend + '/api/auth/jwks',
    requiredScopes: ['mcp:tools'],
    jwtVerifyOptions: {typ: 'at+jwt', requiredClaims: ['azp', 'sub', 'exp']},
  },
  () => new Response(null, {status: 204}),
);
