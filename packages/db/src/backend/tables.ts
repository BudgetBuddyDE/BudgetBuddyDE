import {sql} from 'drizzle-orm';
import {
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {uuidv7} from 'uuidv7';
import {user} from '../auth';
import {budgetType, executionPlanType, reportDeliveryStatus} from './enums';
import {backendSchema} from './schema';

export const paymentMethods = backendSchema.table(
  'payment_method',
  {
    id: uuid('payment_method_id').primaryKey().defaultRandom(),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    name: varchar({length: 40}).notNull(),
    provider: varchar({length: 32}).notNull(),
    address: varchar({length: 32}).notNull(),
    description: text(),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  table => [index('payment_method_owner_updated_at_idx').on(table.ownerId, table.updatedAt)],
);

export const preferences = backendSchema.table(
  'preference',
  {
    ownerId: varchar('owner_id')
      .primaryKey()
      .references(() => user.id, {onDelete: 'cascade'}),
    onboardingCompleted: boolean('onboarding_completed').default(false).notNull(),
    language: varchar({length: 8}).default('en_US').notNull(),
    // The longest IANA time zone name is 32 characters (America/Argentina/ComodRivadavia), but we allow for some future-proofing with 64 characters.
    timeZone: varchar('time_zone', {length: 64}).default('Europe/Berlin').notNull(),
    currency: varchar({length: 3}).default('EUR').notNull(),
    reportEnabled: boolean('report_enabled').default(false).notNull(),
    reportOptedInAt: timestamp('report_opted_in_at', {withTimezone: true}),
    reportOptedOutAt: timestamp('report_opted_out_at', {withTimezone: true}),
    reportConsentVersion: varchar('report_consent_version', {length: 32}),
    reportForceRedeliveryAt: timestamp('report_force_redelivery_at', {withTimezone: true}),
    reportLastDeliveryAt: timestamp('report_last_delivery_at', {withTimezone: true}),
    reportLastDeliveryStatus: varchar('report_last_delivery_status', {length: 16}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  table => [
    index('preference_report_enabled_owner_idx')
      .on(table.ownerId)
      .where(sql`${table.reportEnabled} = true`),
  ],
);

export const reportDeliveries = backendSchema.table(
  'report_delivery',
  {
    id: uuid('report_delivery_id').primaryKey().defaultRandom(),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    periodKey: varchar('period_key', {length: 7}).notNull(),
    contentHash: varchar('content_hash', {length: 64}).notNull(),
    deliveryKey: varchar('delivery_key').notNull(),
    forced: boolean().default(false).notNull(),
    forceRequestedAt: timestamp('force_requested_at', {withTimezone: true}),
    status: reportDeliveryStatus('status').default('pending').notNull(),
    attemptCount: integer('attempt_count').default(1).notNull(),
    resendMessageId: varchar('resend_message_id', {length: 128}),
    errorCode: varchar('error_code', {length: 64}),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
    sentAt: timestamp('sent_at', {withTimezone: true}),
  },
  table => [
    uniqueIndex('report_delivery_delivery_key_idx').on(table.deliveryKey),
    index('report_delivery_owner_period_sent_at_idx').on(table.ownerId, table.periodKey, table.sentAt),
  ],
);

export const categories = backendSchema.table(
  'category',
  {
    id: uuid('category_id').primaryKey().defaultRandom(),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    name: varchar({length: 40}).notNull(),
    description: text(),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  table => [index('category_owner_updated_at_idx').on(table.ownerId, table.updatedAt)],
);

export const transactions = backendSchema.table(
  'transaction',
  {
    id: uuid('transaction_id').primaryKey().defaultRandom(),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    categoryId: uuid('category_id')
      .references(() => categories.id, {onDelete: 'cascade'})
      .notNull(),
    paymentMethodId: uuid('payment_method_id')
      .references(() => paymentMethods.id, {onDelete: 'cascade'})
      .notNull(),
    processedAt: timestamp('processed_at').notNull(),
    receiver: varchar({length: 100}).notNull(),
    transferAmount: doublePrecision('transfer_amount').notNull(),
    information: text(),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  table => [
    index('transaction_owner_processed_at_idx').on(table.ownerId, table.processedAt),
    index('transaction_owner_category_idx').on(table.ownerId, table.categoryId),
    index('transaction_owner_payment_method_idx').on(table.ownerId, table.paymentMethodId),
  ],
);

export const recurringPayments = backendSchema.table(
  'recurring_payment',
  {
    id: uuid('recurring_payment_id').primaryKey().defaultRandom(),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    categoryId: uuid('category_id')
      .references(() => categories.id, {onDelete: 'cascade'})
      .notNull(),
    paymentMethodId: uuid('payment_method_id')
      .references(() => paymentMethods.id, {onDelete: 'cascade'})
      .notNull(),
    executionPlan: executionPlanType('execution_plan').default('monthly').notNull(),
    startsOn: date('starts_on', {mode: 'string'}).notNull(),
    paused: boolean().default(false).notNull(),
    receiver: varchar({length: 100}).notNull(),
    transferAmount: doublePrecision('transfer_amount').notNull(),
    information: text(),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  table => [
    index('recurring_payment_recurrence_idx').on(table.ownerId, table.paused, table.startsOn),
    index('recurring_payment_job_idx').on(table.paused, table.startsOn),
  ],
);

export const recurringPaymentExecutions = backendSchema.table(
  'recurring_payment_execution',
  {
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    // Deliberately not a foreign key: deleting a schedule must not reset its execution history.
    recurringPaymentId: uuid('recurring_payment_id').notNull(),
    scheduledFor: date('scheduled_for', {mode: 'string'}).notNull(),
    executedAt: timestamp('executed_at', {withTimezone: true}).defaultNow().notNull(),
    transactionId: uuid('transaction_id').references(() => transactions.id, {onDelete: 'set null'}),
    content: text('content'),
    contentHash: varchar('content_hash', {length: 64}).notNull(),
  },
  table => [
    primaryKey({
      name: 'recurring_payment_execution_pkey',
      columns: [table.ownerId, table.recurringPaymentId, table.scheduledFor, table.contentHash],
    }),
    index('recurring_payment_execution_transaction_idx').on(table.transactionId),
  ],
);

export const budgets = backendSchema.table(
  'budget',
  {
    id: uuid('budget_id').primaryKey().defaultRandom(),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    type: budgetType('type').notNull(),
    name: varchar({length: 32}).notNull(),
    budget: doublePrecision().notNull(),
    description: text(),
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', {withTimezone: true})
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  table => [index('budget_owner_updated_at_idx').on(table.ownerId, table.updatedAt)],
);

export const budgetCategories = backendSchema.table(
  'budget_category',
  {
    budgetId: uuid('budget_id')
      .notNull()
      .references(() => budgets.id, {onDelete: 'cascade'}),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, {onDelete: 'cascade'}),
  },
  table => [
    primaryKey({
      name: 'budget_category_pkey',
      columns: [table.budgetId, table.categoryId],
    }),
  ],
);

export const attachments = backendSchema.table(
  'attachment',
  {
    // UUID V7 is used for attachment IDs to embed timestamp information
    // Therefore we set `defaultRandom()` to false and generate the ID manually upon insertion
    id: uuid('attachment_id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    ownerId: varchar('owner_id')
      .notNull()
      .references(() => user.id, {onDelete: 'cascade'}),
    fileName: varchar({length: 255}).notNull(), // Original file name with extension
    fileExtension: varchar({length: 16}).notNull(), // File extension only
    contentType: varchar({length: 128}).notNull(), // MIME type
    location: text().notNull().unique(), // Storage location path
    createdAt: timestamp('created_at', {withTimezone: true}).defaultNow().notNull(),
  },
  table => [index('attachment_owner_idx').on(table.ownerId)],
);

export const transactionAttachments = backendSchema.table(
  'transaction_attachment',
  {
    transactionId: uuid('transaction_id').references(() => transactions.id, {
      onDelete: 'cascade',
    }),
    attachmentId: uuid('attachment_id').references(() => attachments.id, {
      onDelete: 'cascade',
    }),
  },
  table => [
    primaryKey({
      name: 'transaction_attachment_pkey',
      columns: [table.transactionId, table.attachmentId],
    }),
    index('transaction_attachment_attachment_id_idx').on(table.attachmentId),
  ],
);
