# `@budgetbuddyde/logger`

Backend, MCP and the Next.js server use `createServiceLogger` from `@budgetbuddyde/logger/node`. The package root and `@budgetbuddyde/logger/console` are browser-safe.

## Application logging

```typescript
import {createServiceLogger} from '@budgetbuddyde/logger/node';

const logger = createServiceLogger({service: 'backend', version: '1.0.0', runtime: 'development'});

logger.info('Listening on %d', 9000);
logger.child({module: 'server'}).error('Error handling /error route', new Error('demo'), {operation: 'handle'});
```

The logger supports `trace`, `debug`, `info`, `warn`, `error`, and `child(context)`. `LOG_LEVEL` defaults to `info`; `silent` disables service logs. Request middleware supplies `requestId`. An active span supplies trace correlation. Root context, child context and call metadata merge in that order.

Use a fixed message and pass an `Error` separately. The first error becomes `err`. `%s`, `%d`, `%j`, `%o`, `%O` and `%%` format strings, numbers, JSON, compact sanitized objects and literal percent signs. An error consumes only an explicit `%o` or `%O` slot: `logger.error('Error handling /error route: %o', new Error('demo'))` prints `Error handling /error route: Error: demo` locally. An extra final plain object supplies metadata.

## Server output and privacy

- Development: Pino Pretty formats local messages, source file names, line numbers and up to four errors in a cause chain. Sensitive sources such as auth, MCP, Redis, storage and database adapters use restricted labels and omit free-form exception text. Known Better Auth diagnostics are mapped to fixed labels and `authReason` values; unknown ones use `Better Auth diagnostic`.
- Production and test: Pino writes JSON with a checked message template, validated fields, an error type and selected codes. Interpolated values, raw exceptions, stacks and causes are omitted. Use structured diagnostics such as `port`, `operation`, `table`, `count` and `retryCount` for values needed here.
- OpenTelemetry: the body is derived from the original template in every runtime. Only approved attributes such as `module`, route templates, timings, auth enums, `error_type` and request context are exported. Local error objects and extra stdout diagnostics stay local. Logs and traces are independently opt-in.

Only pass developer-controlled labels and safe arguments. Never interpolate user input directly into the first argument. Avoid request bodies, financial data, credentials, IDs, signed URLs, SQL and SDK responses. Redaction covers known patterns and nested keys; arbitrary free text can still contain private data. Use the existing request pseudonym for account correlation. Keep development output local.

## Compatibility helpers

`createLogger`, `createNoopLogger`, and `getLogLevel` remain available from the package root. Without configured sinks, `createLogger` uses the matching console method or `console.log`. Custom sinks receive normalized events; the server field restrictions apply only to the Node logger. Use `NEXT_PUBLIC_LOG_LEVEL` for the browser.
