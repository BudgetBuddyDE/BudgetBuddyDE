import {TransactionAttachmentHandler} from './index';
import {config} from '../../config';

let attachmentService: TransactionAttachmentHandler | undefined;

export function getAttachmentService(): TransactionAttachmentHandler {
  attachmentService ??= new TransactionAttachmentHandler(config.getRequiredObjectStorageConfig().bucketName);
  return attachmentService;
}
