import {createLogger, createNoopLogger, getLogLevel} from './index';
import {formatLogMessage, normalizeLogEvent} from './normalizer';

describe('logger facade', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('writes normalized events to the matching console method by default', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});

    createLogger().child({requestId: 'request'}).info('Saved %s', 'entity');

    expect(info).toHaveBeenCalledExactlyOnceWith({level: 'info', message: 'Saved entity', requestId: 'request'});
  });

  it('falls back to console.log when an empty sink list has no matching console method', () => {
    const target = {log: vi.fn()};
    vi.stubGlobal('console', target);

    createLogger({sinks: []}).warn('Saved');

    expect(target.log).toHaveBeenCalledExactlyOnceWith({level: 'warn', message: 'Saved'});
  });

  it('writes every supported level and observes the threshold', () => {
    const events: unknown[] = [];
    const logger = createLogger({sinks: [event => events.push(event)], threshold: 'info'});

    logger.trace('trace');
    logger.debug('debug');
    logger.info('info');
    logger.warn('warn');
    logger.error('error');

    expect(events).toMatchObject([{level: 'info'}, {level: 'warn'}, {level: 'error'}]);
  });

  it('merges root, child, and call context in precedence order without allowing reserved fields', () => {
    const events: unknown[] = [];
    const logger = createLogger({
      sinks: [event => events.push(event)],
      context: {service: 'root', shared: 'root', level: 'bad'},
    });

    logger.child({shared: 'child', requestId: 'request', message: 'bad'}).info('Saved', {
      shared: 'call',
      entityId: 'entity',
      error: 'bad',
    });

    expect(events).toEqual([
      {
        service: 'root',
        shared: 'call',
        requestId: 'request',
        entityId: 'entity',
        level: 'info',
        message: 'Saved',
      },
    ]);
  });

  it('forwards each normalized event to every sink in declaration order', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const received: string[] = [];
    const logger = createLogger({
      sinks: [event => received.push(`first:${event.message}`), event => received.push(`second:${event.message}`)],
    });

    logger.info('Saved', {entityId: 'entity'});

    expect(received).toEqual(['first:Saved', 'second:Saved']);
    expect(info).not.toHaveBeenCalled();
  });

  it('does not invoke sinks below the configured threshold', () => {
    const sink = vi.fn();
    const logger = createLogger({sinks: [sink], threshold: 'silent'});

    logger.error('Ignored');

    expect(sink).not.toHaveBeenCalled();
  });

  it('creates a no-op logger whose children remain no-op', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logger = createNoopLogger({service: 'test'});

    logger.child({requestId: 'request'}).error('Ignored', new Error('failure'));

    expect(error).not.toHaveBeenCalled();
  });

  it('parses thresholds and falls back for unknown values', () => {
    expect(getLogLevel(' TRACE ')).toBe('trace');
    expect(getLogLevel('silent')).toBe('silent');
    expect(getLogLevel('crit')).toBe('info');
    expect(getLogLevel('unknown')).toBe('info');
  });
});

describe('message normalization', () => {
  it('formats supported placeholders without consuming %%', () => {
    expect(formatLogMessage('name=%s count=%d json=%j %%', ['Ada', '4', {active: true}])).toBe(
      'name=Ada count=4 json={"active":true} %',
    );
  });

  it('uses a trailing plain object as metadata only when arguments exceed consuming placeholders', () => {
    const metadata = {requestId: 'request'};

    expect(normalizeLogEvent('info', 'User %s', ['Ada', metadata])).toMatchObject({
      message: 'User Ada',
      requestId: 'request',
    });
    expect(normalizeLogEvent('info', 'User %s', [metadata])).toEqual({
      level: 'info',
      message: 'User {"requestId":"request"}',
    });
  });

  it('keeps errors raw and excludes them from metadata and template arguments', () => {
    const error = new Error('failure');
    const event = normalizeLogEvent('error', 'Failed: %s', [error, 'retry', {requestId: 'request'}]);

    expect(event).toMatchObject({level: 'error', message: 'Failed: retry', requestId: 'request'});
    expect(event.error).not.toBe(error);
    expect(event.error).toMatchObject({message: 'failure'});
  });

  it('uses explicit object placeholders for errors without consuming the trailing metadata', () => {
    const error = new TypeError('demo');
    expect(
      normalizeLogEvent('error', 'Failed %s: %o %% %O', ['POST', error, {active: true}, {retryCount: 2}]),
    ).toMatchObject({
      message: 'Failed POST: TypeError: demo % {"active":true}',
      error: {name: 'TypeError', message: 'demo'},
      retryCount: 2,
    });
    expect(normalizeLogEvent('error', 'Failed', [error, {module: 'server'}])).toMatchObject({
      module: 'server',
      message: 'Failed',
      error: {message: 'demo'},
    });
  });

  it('redacts before interpolation, bounds recursion and never invokes object serialization hooks', () => {
    const hook = vi.fn(() => {
      throw new Error('unexpected');
    });
    const value = {
      ok: true,
      nested: {password: 'PRIVATE', userId: 'PRIVATE', amount: 98765, account: 'PRIVATE', username: 'PRIVATE'},
      description: 'PRIVATE',
      information: 'PRIVATE',
      categoryId: 'PRIVATE',
      transferAmount: 98765,
      big: 42n,
      toJSON: hook,
      get hidden() {
        return hook();
      },
    };
    Object.assign(value, {self: value});
    const event = normalizeLogEvent('debug', 'input %j', [value, {authorization: 'PRIVATE'}]);
    expect(event.message).toContain('"ok":true');
    expect(event.message).toContain('Circular');
    expect(JSON.stringify(event)).not.toMatch(/PRIVATE|98765/);
    expect(hook).not.toHaveBeenCalled();
    expect(value.nested.password).toBe('PRIVATE');
  });

  it('bounds error chains, preserves custom types and hides external payloads and their causes', () => {
    class ImportError extends Error {}
    const external = Object.assign(new Error('PRIVATE'), {query: 'PRIVATE', cause: new Error('PRIVATE')});
    const failure = Object.assign(new ImportError('Failed for user PRIVATE'), {cause: external});
    const event = normalizeLogEvent('error', failure, []);
    expect(event.message).toContain('ImportError: Failed');
    expect(event.error?.cause).toMatchObject({message: '[REDACTED]', cause: {message: '[REDACTED]'}});
    expect([event.message, event.error?.stack, JSON.stringify(event)].join()).not.toContain('PRIVATE');
    let chain = new Error('too deep');
    for (let i = 0; i < 4; i++) chain = Object.assign(new Error('failure'), {cause: chain});
    expect(normalizeLogEvent('error', chain, []).error).not.toHaveProperty('cause.cause.cause.cause');
  });

  it('survives a value that throws during inspection', () => {
    const sink = vi.fn();
    const {proxy, revoke} = Proxy.revocable({}, {});
    revoke();
    createLogger({sinks: [sink]}).error('Failed %o', proxy);
    expect(sink).toHaveBeenCalledWith({level: 'error', message: 'Unserializable log event'});
  });

  it('protects credentials, financial details and cyclic error causes', () => {
    const error = Object.assign(new Error('demo password=PRIVATE'), {code: 'ECONNREFUSED'});
    Object.assign(error, {cause: error});
    const event = normalizeLogEvent('error', 'Failed: %O', [error]);
    expect(event.error).toMatchObject({message: 'demo password=[REDACTED]', code: 'ECONNREFUSED'});
    expect(event.error?.stack).not.toContain('PRIVATE');
    expect(event.message).not.toContain('PRIVATE');
    for (const data of [
      'Authorization: Bearer PRIVATE',
      'Cookie: session=PRIVATE; other=PRIVATE',
      'postgresql://db:PRIVATE@host/db',
      'redis://:PRIVATE@host',
      'https://auth.test/callback?code=PRIVATE&state=PRIVATE',
      'ada@PRIVATE.test',
      'OTEL_EXPORTER_OTLP_HEADERS=x-key=PRIVATE',
      'userId=PRIVATE',
      'Failed: user id=PRIVATE',
      'Error: password=PRIVATE',
      'Error: token=PRIVATE',
      'Failed query: select PRIVATE',
      'SQL: SELECT PRIVATE FROM accounts',
      'insert into transactions values (PRIVATE)',
      'AWS_SECRET_ACCESS_KEY=PRIVATE',
      'categoryId=PRIVATE',
      'amount=PRIVATE',
      'LOG_USER_PSEUDONYM_KEY=PRIVATE',
    ]) {
      const result = normalizeLogEvent('error', 'Failed %s', [data, new Error(data)]);
      expect([result.message, result.error?.stack, result.error?.message].join()).not.toContain('PRIVATE');
    }
  });
});
