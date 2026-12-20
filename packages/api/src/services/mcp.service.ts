import {z} from 'zod';
import {BackendService} from './backend.service';

export const mcpScopes = [
  'mcp:tools',
  'mcp:read',
  'mcp:write',
  'mcp:destructive',
  'mcp:attachments',
  'offline_access',
] as const;
export type McpScope = (typeof mcpScopes)[number];
export const McpCredential = z.strictObject({
  kind: z.enum(['oauth', 'api-key']),
  credential: z.string().min(1).max(16384),
});
export const McpAccess = z.object({
  accessToken: z.string().min(1),
  userPseudonym: z
    .string()
    .regex(/^usr_[a-f0-9]{64}$/)
    .optional(),
  scopes: z.array(z.enum(mcpScopes)),
});

export class McpService extends BackendService {
  /** Service credentials and the issued token must never enter a browser cache or a decorator log. */
  exchange(input: z.infer<typeof McpCredential>, serviceSecret: string, signal?: AbortSignal) {
    return this.requestJson(
      this.getBaseRequestPath() + '/exchange',
      {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Basic ' + btoa('budgetbuddy-mcp:' + serviceSecret),
        },
        body: JSON.stringify(input),
      },
      McpAccess,
    );
  }
}
