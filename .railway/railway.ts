import {
  bucket,
  database,
  defineRailway,
  github,
  group,
  image,
  preserve,
  project,
  ref,
  service,
  volume,
} from 'railway/iac';

const singleReplica = {
  runtime: 'V2',
  numReplicas: 1,
  multiRegionConfig: {'europe-west4-drams3a': {numReplicas: 1}},
};

function workspace(name: 'backend' | 'mcp' | 'webapp') {
  const filter = '--filter=@budgetbuddyde/' + name;
  const webapp = name === 'webapp';
  return {
    build: {
      builder: 'RAILPACK' as const,
      buildEnvironment: 'V3' as const,
      buildCommand: 'vp install --frozen-lockfile && pnpm exec turbo run build ' + filter,
      watchPatterns: [
        webapp ? '/apps/webapp/**' : '/services/' + name + '/**',
        '/packages/**',
        '/package.json',
        '/pnpm-lock.yaml',
        '/pnpm-workspace.yaml',
        '/turbo.json',
      ],
    },
    deploy: {
      ...singleReplica,
      startCommand: webapp
        ? 'pnpm ' + filter + ' start'
        : `node --optimize-for-size services/${name}/build/src/server.js`,
      healthcheckPath: webapp ? '/api/health' : '/health',
      healthcheckTimeout: 60,
      sleepApplication: false,
      restartPolicyType: 'ON_FAILURE' as const,
      restartPolicyMaxRetries: 1,
    },
  };
}

export default defineRailway(ctx => {
  const mcpUrl = 'https://mcp.budget-buddy.de/mcp';
  // Match the deployed images and data directories instead of using SDK defaults.
  const pg = {
    image: 'ghcr.io/railwayapp-templates/postgres-ssl:17',
    output: 'DATABASE_URL',
    defaultMountPath: '/var/lib/postgresql/data',
  };
  const BudgetBuddyDE = github('BudgetBuddyDE/BudgetBuddyDE', {branch: 'main', checkSuites: true});

  const PostgresTest = database('Postgres (Test)', 'postgres', {
    ...pg,
    region: 'europe-west4-drams3a',
    volume: {
      alerts: {usage: {'100': {}, '80': {}, '95': {}}},
      allowOnlineResize: true,
      region: 'europe-west4-drams3a',
      sizeMB: 50000,
    },
  });
  PostgresTest.deploy = {
    limitOverride: {containers: {cpu: 0.5, memoryBytes: 500000000}},
    multiRegionConfig: {'europe-west4-drams3a': {numReplicas: 1}},
  };
  PostgresTest.networking = {privateNetworkEndpoint: 'postgres-qehc', tcpProxies: {'5432': {}}};
  const Cache = database('Cache', 'redis', {
    image: 'redis:8.2.1',
    output: 'REDIS_URL',
    defaultMountPath: '/data',
    region: 'europe-west4-drams3a',
    volume: {
      alerts: {usage: {'100': {}, '80': {}, '95': {}}},
      allowOnlineResize: true,
      region: 'europe-west4-drams3a',
      sizeMB: 50000,
    },
  });
  Cache.deploy = {
    multiRegionConfig: {'europe-west4-drams3a': {numReplicas: 1}},
    startCommand:
      '/bin/sh -c "rm -rf $RAILWAY_VOLUME_MOUNT_PATH/lost+found/ && exec docker-entrypoint.sh redis-server --requirepass $REDIS_PASSWORD --save 60 1 --dir $RAILWAY_VOLUME_MOUNT_PATH"',
  };
  Cache.networking = {privateNetworkEndpoint: 'n-cache'};
  const Postgres = database('Postgres', 'postgres', {
    ...pg,
    region: 'europe-west4-drams3a',
    volume: {
      alerts: {usage: {'100': {}, '80': {}, '95': {}}},
      allowOnlineResize: true,
      backupSchedules: ['DAILY'],
      region: 'europe-west4-drams3a',
      sizeMB: 50000,
    },
  });
  Postgres.deploy = {multiRegionConfig: {'europe-west4-drams3a': {numReplicas: 1}}};
  Postgres.networking = {privateNetworkEndpoint: 'postgres-28e75824', tcpProxies: {'5432': {}}};
  const drizzleGatewayVolume = volume('drizzle-gateway-volume', {
    alerts: {usage: {'100': {}, '80': {}, '95': {}}},
    allowOnlineResize: true,
    region: 'europe-west4-drams3a',
    sizeMB: 50000,
  });
  const attachments = bucket('attachments', {region: 'ams'});
  const Documentation = service('Documentation', {
    source: BudgetBuddyDE,
    build: {
      buildEnvironment: 'V3',
      builder: 'DOCKERFILE',
      dockerfilePath: '/apps/documentation/Dockerfile',
      watchPatterns: ['/apps/documentation/**'],
    },
    replicas: {'europe-west4-drams3a': 1},
    deploy: {limitOverride: {containers: {cpu: 0.5, memoryBytes: 500000000}}},
    domains: [{domain: 'docs.budget-buddy.de', port: 80}],
    networking: {privateNetworkEndpoint: 'budgetbuddyde-3063021f'},
    tracing: {autoInstrumentation: true},
    cdn: {enabled: true},
  });
  // The existing Railway service name includes a trailing space.
  const Website = service('Website ', {
    source: github('BudgetBuddyDE/BudgetBuddyDE', {branch: 'main', checkSuites: true, rootDirectory: '/apps/website'}),
    build: {buildEnvironment: 'V3', builder: 'RAILPACK', watchPatterns: ['/apps/website/**']},
    deploy: {
      ...singleReplica,
      limitOverride: {containers: {cpu: 0.5, memoryBytes: 500000000}},
      restartPolicyType: 'ALWAYS',
      sleepApplication: true,
    },
    domains: [{domain: 'budget-buddy.de', port: 80}],
    networking: {privateNetworkEndpoint: 'budgetbuddyde'},
    tracing: {autoInstrumentation: true},
    cdn: {enabled: true},
  });
  const Backend = service('Backend', {
    source: BudgetBuddyDE,
    ...workspace('backend'),
    domains: ['prod.backend.budget-buddy.de'],
    networking: {privateNetworkEndpoint: 'n-backend'},
    tracing: {enabled: true, autoInstrumentation: true},
    env: {
      MCP_PUBLIC_URL: mcpUrl,
      MCP_SERVICE_SECRET: {generator: '${{secret(64)}}', isSealed: true},
      AUTH_SECRET: preserve(),
      AUTH_SERVICE_HOST: preserve(),
      AWS_ACCESS_KEY_ID: preserve(),
      AWS_DEFAULT_REGION: preserve(),
      AWS_ENDPOINT_URL: preserve(),
      AWS_S3_BUCKET_NAME: preserve(),
      AWS_SECRET_ACCESS_KEY: preserve(),
      BASE_URL: preserve(),
      DATABASE_URL: preserve(),
      GITHUB_CLIENT_ID: preserve(),
      GITHUB_CLIENT_SECRET: preserve(),
      GOOGLE_CLIENT_ID: preserve(),
      GOOGLE_CLIENT_SECRET: preserve(),
      LOG_LEVEL: preserve(),
      OTEL_EXPORTER_OTLP_ENDPOINT: preserve(),
      OTEL_EXPORTER_OTLP_HEADERS: preserve(),
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: preserve(),
      OTEL_EXPORTER_OTLP_PROTOCOL: preserve(),
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: preserve(),
      OTEL_SERVICE_NAME: preserve(),
      OTEL_TRACES_EXPORTER: 'otlp',
      REDIS_DB: preserve(),
      REDIS_URL: preserve(),
      RESEND_API_KEY: preserve(),
      TIMEZONE: preserve(),
      TRUSTED_ORIGINS: preserve(),
    },
  });
  const webapp = workspace('webapp');
  const Webapp = service('Webapp', {
    source: BudgetBuddyDE,
    build: webapp.build,
    deploy: {
      ...webapp.deploy,
      startCommand: 'node --optimize-for-size apps/webapp/node_modules/next/dist/bin/next start apps/webapp',
      limitOverride: {containers: {cpu: 4, memoryBytes: 4000000000}},
    },
    domains: ['app.budget-buddy.de'],
    networking: {privateNetworkEndpoint: 'n-webapp'},
    tracing: {autoInstrumentation: true},
    env: {
      NEXT_OTEL_VERBOSE: preserve(),
      NEXT_PUBLIC_AUTH_SERVICE_HOST: preserve(),
      NEXT_PUBLIC_BACKEND_SERVICE_HOST: preserve(),
      OTEL_EXPORTER_OTLP_ENDPOINT: preserve(),
      OTEL_EXPORTER_OTLP_HEADERS: preserve(),
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: preserve(),
      OTEL_EXPORTER_OTLP_PROTOCOL: preserve(),
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: preserve(),
      OTEL_SERVICE_NAME: preserve(),
    },
  });
  const DrizzleGateway = service('Drizzle Gateway', {
    source: image('ghcr.io/drizzle-team/gateway:latest'),
    build: {builder: 'RAILPACK'},
    healthcheck: '/health',
    replicas: {'europe-west4-drams3a': 1},
    deploy: {sleepApplication: true},
    domains: ['db.gateway.budget-buddy.de'],
    networking: {privateNetworkEndpoint: 'drizzle-gateway'},
    volumeMounts: {'/app': drizzleGatewayVolume},
    env: {MAIN_DB_URL: preserve(), MASTERPASS: preserve()},
  });
  const MCP = service('MCP', {
    source: BudgetBuddyDE,
    ...workspace('mcp'),
    // Register mcp.budget-buddy.de in Railway on port 8070 before declaring the domain binding.
    tracing: {enabled: true, autoInstrumentation: true},
    env: {
      NODE_ENV: 'production',
      PORT: '8070',
      MCP_PUBLIC_URL: mcpUrl,
      MCP_SERVICE_SECRET: ref(Backend, 'MCP_SERVICE_SECRET'),
      BACKEND_SERVICE_HOST: 'https://prod.backend.budget-buddy.de',
      OTEL_EXPORTER_OTLP_ENDPOINT: preserve(),
      OTEL_EXPORTER_OTLP_HEADERS: preserve(),
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: preserve(),
      OTEL_EXPORTER_OTLP_PROTOCOL: preserve(),
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: preserve(),
      OTEL_SERVICE_NAME: preserve(),
      OTEL_TRACES_EXPORTER: 'otlp',
      TRUSTED_ORIGINS: 'https://app.budget-buddy.de',
      REDIS_URL: ref(Cache, 'REDIS_URL'),
      REDIS_DB: '1',
      TRUST_PROXY: '1',
    },
  });
  const Services = group('Services', [Backend, MCP]);
  const Storage = group('Storage', [attachments]);
  const Apps = group('Apps', [Documentation, Website, Webapp]);
  const Persistence = group('Persistence', [Cache, Postgres]);

  return project('App', {
    id: '8674d031-2d42-49d5-b756-bcc2cfcc2b47',
    variables: {managed: true},
    resources: [PostgresTest, DrizzleGateway, drizzleGatewayVolume, Services, Storage, Apps, Persistence],
  });
});
