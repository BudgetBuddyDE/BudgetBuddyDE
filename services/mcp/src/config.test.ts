it('resolves the log level from the supplied environment', async () => {
  const env = {MCP_SERVICE_SECRET: 's'.repeat(32)};
  vi.stubEnv('MCP_SERVICE_SECRET', env.MCP_SERVICE_SECRET);
  try {
    const {loadConfig} = await import('./config');
    expect(loadConfig(env).log.level).toBe('info');
    expect(loadConfig({...env, LOG_LEVEL: 'DEBUG'}).log.level).toBe('debug');
  } finally {
    vi.unstubAllEnvs();
  }
});
