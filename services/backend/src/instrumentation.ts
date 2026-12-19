import 'dotenv/config';
import {startTelemetry} from '@budgetbuddyde/logger/instrumentation';
import {version} from '../package.json';
startTelemetry('backend', version);
