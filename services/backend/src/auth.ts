import {apiKey} from '@better-auth/api-key';
import * as authSchema from '@budgetbuddyde/db/auth';
import {type BetterAuthOptions, betterAuth, type Logger} from 'better-auth';
import {drizzleAdapter} from 'better-auth/adapters/drizzle';
import {openAPI} from 'better-auth/plugins';
import {config} from './config';
import {db} from './db';
import {getAuthRedisClient} from './db/redis';
import {logger} from './lib/logger';
import {initializePreferences} from './lib/preferences';
import {defaultScope, oauthPlugins} from './oauth/provider';

const authLogger = logger.child({module: 'auth'});

const options = {
  disabledPaths: ['/token', '/oauth2/update-consent', '/oauth2/delete-consent'],
  hooks: {before: defaultScope},
  secret: config.auth.secret,
  baseURL: config.auth.baseUrl,
  basePath: '/api/auth',
  appName: config.service,
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: authSchema,
    transaction: true,
  }),
  databaseHooks: {
    user: {
      create: {
        async after(user) {
          try {
            await initializePreferences(user.id);
          } catch (error) {
            authLogger.error('Failed to initialize preferences for newly registered user', error, {userId: user.id});
            // User creation may already be committed; preferences can be repaired on the next request.
          }
        },
      },
    },
  },
  secondaryStorage: config.auth.redis.url
    ? {
        set(key, value, ttl) {
          const client = getAuthRedisClient();
          return client.set(key, value, 'EX', ttl || 10).then(() => undefined);
        },
        get(key) {
          const client = getAuthRedisClient();
          return client.get(key);
        },
        async getAndDelete(key) {
          return getAuthRedisClient().getdel(key);
        },
        async increment(key, ttl) {
          const value = await getAuthRedisClient().eval(
            "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return n",
            1,
            key,
            ttl,
          );
          return Number(value);
        },
        delete(key) {
          const client = getAuthRedisClient();
          return client.del(key).then(() => undefined);
        },
      }
    : undefined,
  logger: {
    disabled: false,
    level: mapLogLevelForBetterAuth(config.log.level),
    log: (level, _message, ...args) => {
      // Better Auth diagnostics can contain unstructured callback URLs and identifiers.
      const severity = level === 'debug' || level === 'warn' || level === 'error' ? level : 'info';
      const failure = args.find(arg => arg instanceof Error);
      const metadata = {authStage: 'better-auth', authLevel: severity};
      if (failure) authLogger[severity]('Better Auth diagnostic', failure, metadata);
      else authLogger[severity]('Better Auth diagnostic', metadata);
    },
  },
  trustedOrigins: config.auth.trustedOrigins,
  session: {
    storeSessionInDatabase: true,
    cookieCache: {
      enabled: true,
      maxAge: 30 * 60, // Cache duration in seconds
    },
  },
  advanced: {
    disableCSRFCheck: config.auth.disableCsrfCheck,
    useSecureCookies: config.runtime === 'production',
    cookiePrefix: 'budget-buddy',
    crossSubDomainCookies: {
      enabled: true,
      domain: config.runtime === 'production' ? '.budget-buddy.de' : 'localhost',
    },
    defaultCookieAttributes: {
      sameSite: 'none',
      secure: true,
    },
  },
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    requireEmailVerification: false,
    revokeSessionsOnPasswordReset: true,
    disableSignUp: config.auth.disableSignUp,
    async sendResetPassword({user: {id, email, name}, url}) {
      authLogger.info('Password reset requested', {userId: id});

      const {resendManager} = await import('./lib/resend');
      const [, error] = await resendManager.sendPasswordReset(email, name, url);
      if (error) {
        authLogger.error('Error while sending password reset email', error);
        return;
      }

      authLogger.info('Password reset email sent');
    },
  },
  user: {
    changeEmail: {
      enabled: true,
      // Do not allow users to update their email without verification to prevent account takeover by changing the email to an email they control
      updateEmailWithoutVerification: false,
      async sendChangeEmailConfirmation({user: {id, email}, url, newEmail}, _request) {
        authLogger.info('Change email verification requested', {userId: id});
        const {resendManager} = await import('./lib/resend');
        const [, error] = await resendManager.sendChangeEmailRequest(email, newEmail, url);
        if (error) {
          authLogger.error('Error while sending verification email', error);
          return;
        }

        authLogger.info('Verification email sent');
      },
    },
    deleteUser: {
      enabled: true,
      async sendDeleteAccountVerification({user: {id, email}, url}) {
        authLogger.info('Delete account requested', {userId: id});

        const {resendManager} = await import('./lib/resend');
        const [, error] = await resendManager.sendAccountDeletionVerification(email, url);
        if (error) {
          authLogger.error('Error while sending account deletion verification email', error);
          return;
        }

        authLogger.info('Account deletion verification email sent');
      },
      async afterDelete(_user) {
        authLogger.info('User deleted');
        // TODO: Delete all user data from other services
      },
    },
  },
  emailVerification: {
    autoSignInAfterVerification: true,
    sendOnSignUp: true,
    sendOnSignIn: true,
    async afterEmailVerification(user, _request) {
      // TODO: Send mail after email verification
      user.emailVerified ? authLogger.info('Email verified') : authLogger.error('Email verification failed');
    },
    async sendVerificationEmail({user: {email}, url}, _request) {
      authLogger.info('Email verification requested');
      const {resendManager} = await import('./lib/resend');
      const [, error] = await resendManager.sendVerificationEmail(email, url);
      if (error) {
        authLogger.error('Error while sending verification email', error);
        return;
      }

      authLogger.info('Verification email sent');
    },
  },
  account: {
    updateAccountOnSignIn: true,
    accountLinking: {
      enabled: true,
      allowUnlinkingAll: false,
      allowDifferentEmails: false,
      trustedProviders: ['email-password', 'github', 'google'],
    },
  },
  socialProviders: {
    github: {
      enabled:
        Boolean(config.auth.socialProviders.github.clientId) &&
        Boolean(config.auth.socialProviders.github.clientSecret),
      clientId: config.auth.socialProviders.github.clientId as string,
      clientSecret: config.auth.socialProviders.github.clientSecret as string,
    },
    google: {
      enabled:
        Boolean(config.auth.socialProviders.google.clientId) &&
        Boolean(config.auth.socialProviders.google.clientSecret),
      clientId: config.auth.socialProviders.google.clientId as string,
      clientSecret: config.auth.socialProviders.google.clientSecret as string,
    },
  },
  plugins: [
    ...oauthPlugins(),
    apiKey({
      defaultPrefix: 'bb-',
      enableSessionForAPIKeys: true,
      requireName: true,
      rateLimit: {
        enabled: true,
        maxRequests: 250,
        timeWindow: 5 * 60 * 1000,
      },
      permissions: {
        // TODO: Implement proper permissions for API keys, e.g. by allowing users to select permissions when creating an API key and storing them in the database
        defaultPermissions(_referenceId, _ctx) {
          // referenceId is either userId or orgId depending on config
          // Fetch user/org role or other data to determine permissions
          return {};
        },
      },
    }),
    config.runtime === 'development' ? openAPI() : null,
  ].filter(p => p !== null),
} satisfies BetterAuthOptions;

export const auth = betterAuth(options);

export function mapLogLevelForBetterAuth(level: typeof config.log.level): Logger['level'] {
  switch (level) {
    case 'trace':
    case 'debug':
      return 'debug';
    case 'info':
      return 'info';
    case 'warn':
      return 'warn';
    case 'error':
    case 'silent':
      return 'error';
    default:
      return undefined;
  }
}
