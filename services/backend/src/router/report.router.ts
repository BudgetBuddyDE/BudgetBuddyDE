import {Router} from 'express';
import {config} from '../config';
import * as reportDomain from '../domain/report';
import {sendDomainResponse} from '../domain/response';

export const reportRouter = Router();

function tokenFromQuery(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

reportRouter.post('/unsubscribe', async (req, res, next) => {
  try {
    sendDomainResponse(res, await reportDomain.unsubscribe(tokenFromQuery(req.query.token)));
  } catch (error) {
    next(error);
  }
});

reportRouter.get('/unsubscribe', (_req, res) => {
  res.redirect(302, `${config.mcp.webOrigin}/settings/reports`);
});
