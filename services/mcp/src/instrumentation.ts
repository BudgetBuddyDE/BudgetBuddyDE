import 'dotenv/config';
import {createRequire} from 'node:module';
import {version} from '../package.json';

const {OTEL_SDK_DISABLED, OTEL_LOGS_EXPORTER, OTEL_TRACES_EXPORTER} = process.env;
// Hooks must be installed synchronously before Express, Redis and the HTTP clients load.
const telemetry: typeof import('@budgetbuddyde/logger/instrumentation') | undefined =
  OTEL_SDK_DISABLED !== 'true' && (OTEL_LOGS_EXPORTER === 'otlp' || OTEL_TRACES_EXPORTER === 'otlp')
    ? createRequire(__filename)('@budgetbuddyde/logger/instrumentation')
    : undefined;
telemetry?.startTelemetry('mcp', version);
export const stopTelemetry = telemetry?.stopTelemetry;
