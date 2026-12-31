import z from 'zod';
import {ApiResponse} from './types/schemas/common.schema';

export const ReportMonth = z.string().regex(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/);
export const ReportRequest = z.strictObject({periodKey: ReportMonth, requestId: z.uuid(), sendEmail: z.boolean()});
export const ReportJob = z.object({
  id: z.uuid(),
  periodKey: ReportMonth,
  status: z.enum(['queued', 'running', 'failed', 'ready']),
  reportId: z.uuid().nullable(),
  reused: z.boolean(),
  errorCode: z.string().nullable(),
  mailStatus: z.enum(['sending', 'sent', 'failed', 'unknown']).nullable(),
});
export const ReportVersion = z.object({
  id: z.uuid(),
  periodKey: ReportMonth,
  version: z.number().int().positive(),
  source: z.enum(['manual', 'automatic']),
  createdAt: z.iso.datetime(),
  dataAt: z.iso.datetime(),
  currency: z.string(),
  bytes: z.number(),
  transactionCount: z.number(),
  income: z.number(),
  expenses: z.number(),
  balance: z.number(),
});
export const ReportArchive = z.object({
  versions: z.array(ReportVersion),
  jobs: z.array(ReportJob),
  next: z.string().nullable(),
});
export const ReportArchiveResponse = ApiResponse.extend({data: ReportArchive});
export const ReportJobResponse = ApiResponse.extend({data: ReportJob});
export const ReportDownloadResponse = ApiResponse.extend({data: z.object({url: z.url()})});
export type TReportJob = z.infer<typeof ReportJob>;
export type TReportRequest = z.infer<typeof ReportRequest>;
export type TReportArchive = z.infer<typeof ReportArchive>;
