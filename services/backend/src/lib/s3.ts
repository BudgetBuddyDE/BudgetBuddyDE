import type {S3Client} from '@aws-sdk/client-s3';
import {config} from '../config';

let s3Client: S3Client | null = null;

export async function getS3Client() {
  if (s3Client !== null) {
    return s3Client;
  }

  const {S3Client} = await import('@aws-sdk/client-s3');
  const objectStorage = config.getRequiredObjectStorageConfig();

  s3Client ??= new S3Client({
    region: objectStorage.region,
    endpoint: objectStorage.endpoint,
    credentials: {
      accessKeyId: objectStorage.accessKeyId,
      secretAccessKey: objectStorage.secretAccessKey,
    },
    forcePathStyle: objectStorage.forcePathStyle,
  });

  return s3Client;
}

/** Destroys the shared S3 client during graceful shutdown. */
export function destroyS3Client(): void {
  s3Client?.destroy();
  s3Client = null;
}
