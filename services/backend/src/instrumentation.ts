import 'dotenv/config';
import {createRequire} from 'node:module';
import {version} from '../package.json';

const {OTEL_SDK_DISABLED, OTEL_LOGS_EXPORTER, OTEL_TRACES_EXPORTER} = process.env;
const telemetry: typeof import('@budgetbuddyde/logger/instrumentation') | undefined =
  OTEL_SDK_DISABLED !== 'true' && (OTEL_LOGS_EXPORTER === 'otlp' || OTEL_TRACES_EXPORTER === 'otlp')
    ? createRequire(__filename)('@budgetbuddyde/logger/instrumentation')
    : undefined;
telemetry?.startTelemetry('backend', version);
export const stopTelemetry = telemetry?.stopTelemetry;
