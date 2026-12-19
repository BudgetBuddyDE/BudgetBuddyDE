import type {Session as AuthSession, User as AuthUser} from 'better-auth';

export interface RequestContext<User = AuthUser, Session = AuthSession> {
  /** Present only after verifying a delegated MCP request. */
  mcpScopes?: string[];
  /**
   * Authenticated user context if available, otherwise null.
   */
  user: User | null;
  /**
   * Authenticated session context if available, otherwise null.
   */
  session: Session | null;
}
