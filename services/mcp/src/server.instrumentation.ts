import 'dotenv/config';
import {startTelemetry, stopTelemetry} from '@budgetbuddyde/logger/instrumentation';
import {version} from '../package.json';
startTelemetry('mcp', version);
// Load HTTP and Redis clients only after instrumentation is registered.
void import('./server').then(({startServer}) => startServer(stopTelemetry));
