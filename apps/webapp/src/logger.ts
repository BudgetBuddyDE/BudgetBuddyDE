import {createLogger, type Logger} from '@budgetbuddyde/logger';
import {createConsoleSink, formatConsoleEvent} from '@budgetbuddyde/logger/console';
import {webappConfig} from './config';

declare global {
  var budgetServerLogger: Logger | undefined;
}
export const logger =
  globalThis.budgetServerLogger ??
  createLogger({
    sinks: [createConsoleSink({formatter: formatConsoleEvent})],
    context: {
      service: webappConfig.service,
      version: webappConfig.version,
      runtime: webappConfig.runtime,
    },
    threshold: webappConfig.log.level,
  });
