import type {NextFunction, Request, Response} from 'express';
import {ApiResponse, HTTPStatusCode} from '../models';
import {requestLogger} from './logRequest.middleware';

const logger = requestLogger.child({middleware: 'handleError'});

export function handleError(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  logger.error('Unhandled request error', err instanceof Error ? err : new Error('Unknown request error'));
  ApiResponse.builder()
    .withStatus(HTTPStatusCode.INTERNAL_SERVER_ERROR)
    .withMessage('Internal Server Error')
    .buildAndSend(res);
}
