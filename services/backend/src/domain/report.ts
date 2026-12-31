import {config} from '../config';
import {invalidateDomainMutation} from './cache';
import {normalizeResponse} from './response';
import {logger} from '../lib/logger';
import {unsubscribeReports} from '../lib/reports/store';
import {verifyUnsubscribeToken} from '../lib/reports/tokens';
import {ApiResponse, HTTPStatusCode} from '../models';

/** Handles signed one-click unsubscribe requests without authentication. */
export async function unsubscribe(token: string | undefined, now = new Date()) {
  const ownerId = verifyUnsubscribeToken(token, config.reports.unsubscribeSecret);
  if (!ownerId) {
    return normalizeResponse(
      ApiResponse.builder().withStatus(HTTPStatusCode.BAD_REQUEST).withMessage('Invalid unsubscribe token').build(),
    );
  }
  await unsubscribeReports(ownerId, now, 'unsubscribed');
  await invalidateDomainMutation(ownerId, '/api/preference');
  logger.info('Report emails unsubscribed', {status: 'unsubscribed'});
  return normalizeResponse(
    ApiResponse.builder()
      .withStatus(HTTPStatusCode.OK)
      .withMessage('Email reports disabled')
      .withData({reportEmailsEnabled: false})
      .withFrom('db')
      .build(),
  );
}
