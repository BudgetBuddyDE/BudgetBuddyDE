import {BackendConfig, getTrustProxy, getRedisDatabase} from './BackendConfig';
import {Config} from './Config';

describe('Config', () => {
  it('stores common service properties', () => {
    const config = new Config({service: 'service', version: '1.0.0', runtime: 'test'});

    expect(config).toMatchObject({service: 'service', version: '1.0.0', runtime: 'test'});
  });

  it('extends the common properties with the backend port', () => {
    const config = new BackendConfig({service: 'backend', version: '1.0.0', runtime: 'test', port: 9000});

    expect(config).toBeInstanceOf(Config);
    expect(config.port).toBe(9000);
  });
  it.each([
    [undefined, 'production', 1],
    [' ', 'production', 1],
    [undefined, 'development', false],
    ['', 'test', false],
    ['true', 'test', true],
    ['false', 'production', false],
    [' 2 ', 'production', 2],
    ['loopback', 'development', 'loopback'],
  ] as const)('parses trust proxy %s in %s', (input, env, expected) =>
    expect(getTrustProxy(input, env)).toBe(expected),
  );
  it.each([
    [undefined, 3],
    [' ', 3],
    ['abc', 3],
    ['0', 0],
  ] as const)('parses Redis index %s', (input, expected) => expect(getRedisDatabase(input, 3)).toBe(expected));
});
