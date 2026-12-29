import {affectedRoutes} from '../lib/cache/dependencies';
import {invalidateUserCaches} from '../middleware/cache.middleware';

/** Shared invalidation for successful REST and MCP mutations. */
export async function invalidateDomainMutation(userId: string, routePath: string): Promise<void> {
  await invalidateUserCaches(userId, affectedRoutes(routePath));
}
