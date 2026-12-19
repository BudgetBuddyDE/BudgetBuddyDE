import * as authSchema from '@budgetbuddyde/db/auth';
import * as schema from '@budgetbuddyde/db/backend';
import {drizzle} from 'drizzle-orm/node-postgres';
import {config} from '../config';
import {dbLogger, pool} from './pool';

const drizzleLogger = dbLogger.child({module: 'drizzle'});

export const db = drizzle({
  client: pool,
  schema: {...schema, ...authSchema},
  logger:
    config.log.level === 'debug'
      ? {
          logQuery(query) {
            drizzleLogger.debug('Query %s executed', query);
          },
        }
      : undefined,
});
