import 'dotenv/config';
import {startTelemetry, stopTelemetry} from '@budgetbuddyde/logger/instrumentation';
import {version} from '../package.json';
startTelemetry('backend', version);
// Load HTTP and database clients only after instrumentation is registered.
void import('./server').then(({startServer}) => startServer(stopTelemetry));
