import 'server-only';
import {startTelemetry, stopTelemetry} from '@budgetbuddyde/logger/instrumentation';
import {createServiceLogger} from '@budgetbuddyde/logger/node';
import {webappConfig} from './config';

export function registerNode() {
  if (globalThis.budgetServerLogger) return;
  startTelemetry('webapp', webappConfig.version);
  globalThis.budgetServerLogger = createServiceLogger({
    service: webappConfig.service,
    runtime: webappConfig.runtime,
    version: webappConfig.version,
  });
  process.once('beforeExit', () => void stopTelemetry());
}
