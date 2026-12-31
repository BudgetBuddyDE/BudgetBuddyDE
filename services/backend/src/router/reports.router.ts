import {ReportMonth, ReportRequest} from '@budgetbuddyde/api/reports';
import {reportVersions} from '@budgetbuddyde/db/backend';
import {and, eq} from 'drizzle-orm';
import {Router, type Request, type Response} from 'express';
import z from 'zod';
import {db} from '../db';
import {sendDomainResponse} from '../domain/response';
import {account, findJob, listArchive, submitReport} from '../lib/reports/jobs';
import {signWorkbook, workbookSize} from '../lib/reports/storage';
import {ApiResponse, HTTPStatusCode} from '../models';

export const reportsRouter = Router();
function fail(res: Response, status: HTTPStatusCode, message: string) {
  sendDomainResponse(res, ApiResponse.builder().withStatus(status).withMessage(message).build());
}
function endpoint(action: (ownerId: string, req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response) => {
    res.set('Cache-Control', 'private, no-store');
    const ownerId = req.context?.user?.id;
    if (!ownerId) return fail(res, 401, 'Unauthorized');
    try {
      if (!(await account(ownerId))) return fail(res, 403, 'Reports disabled');
      await action(ownerId, req, res);
    } catch {
      fail(res, 503, 'Report service unavailable');
    }
  };
}

reportsRouter.get(
  '/',
  endpoint(async (ownerId, req, res) => {
    const parsed = ReportMonth.optional().safeParse(req.query.before);
    if (!parsed.success) return fail(res, 400, 'Invalid month');
    sendDomainResponse(
      res,
      ApiResponse.builder()
        .withData(await listArchive(ownerId, parsed.data))
        .build(),
    );
  }),
);
reportsRouter.post(
  '/',
  endpoint(async (ownerId, req, res) => {
    const input = ReportRequest.safeParse(req.body);
    if (!input.success) return fail(res, 400, 'Invalid request');
    const id = await submitReport(ownerId, input.data);
    if (id === 'invalid') return fail(res, 400, 'Invalid month or request ID');
    if (id === 'disabled' || id === 'unverified') return fail(res, 403, 'Reports disabled or email unverified');
    if (id === 'limited') return fail(res, 429, 'Too many reports');
    sendDomainResponse(
      res,
      ApiResponse.builder()
        .withStatus(202)
        .withData(await findJob(ownerId, id))
        .build(),
    );
  }),
);
reportsRouter.get(
  '/jobs/:id',
  endpoint(async (ownerId, req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    const row = id.success ? await findJob(ownerId, id.data) : undefined;
    if (!row) return fail(res, 404, 'Job not found');
    sendDomainResponse(res, ApiResponse.builder().withData(row).build());
  }),
);
reportsRouter.get(
  '/:id/download',
  endpoint(async (ownerId, req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return fail(res, 404, 'Report not found');
    const [row] = await db
      .select()
      .from(reportVersions)
      .where(and(eq(reportVersions.ownerId, ownerId), eq(reportVersions.id, id.data)));
    if (!row?.version || !row.bytes || (await workbookSize(row.objectKey)) !== row.bytes)
      return fail(res, 404, 'Report not found');
    const url = await signWorkbook(row.objectKey, row.periodKey, row.version);
    sendDomainResponse(res, ApiResponse.builder().withData({url}).build());
  }),
);
