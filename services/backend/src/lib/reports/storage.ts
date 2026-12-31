import {setTimeout as delay} from 'node:timers/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import {getSignedUrl} from '@aws-sdk/s3-request-presigner';
import {REPORT_WORKBOOK_MIME} from './email';
import {config} from '../../config';
import {getS3Client} from '../s3';

function location(Key: string) {
  return {Bucket: config.getRequiredObjectStorageConfig().bucketName, Key};
}
export function archiveKey(ownerId: string, month: string, id: string) {
  return `${ownerId}/reports/${month}/${id}.xlsx`;
}

export async function uploadWorkbook(key: string, body: Buffer) {
  const client = await getS3Client();
  await client.send(
    new PutObjectCommand({...location(key), Body: body, ContentType: REPORT_WORKBOOK_MIME, IfNoneMatch: '*'}),
  );
}
export async function workbookSize(key: string) {
  try {
    const result = await (await getS3Client()).send(new HeadObjectCommand(location(key)));
    return result.ContentLength;
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFound' || error.name === 'NoSuchKey')) return undefined;
    throw error;
  }
}
export async function readWorkbook(key: string) {
  const {Body} = await (await getS3Client()).send(new GetObjectCommand(location(key)));
  if (!Body) throw new Error('Empty report object');
  return Buffer.from(await Body.transformToByteArray());
}
export async function signWorkbook(key: string, month: string, version: number) {
  return getSignedUrl(
    await getS3Client(),
    new GetObjectCommand({
      ...location(key),
      ResponseContentDisposition: `attachment; filename="budgetbuddy-${month}-v${version}.xlsx"`,
    }),
    {expiresIn: 60},
  );
}
export async function removeWorkbook(key: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      await (await getS3Client()).send(new DeleteObjectCommand(location(key)));
      return;
    } catch (error) {
      if (attempt >= 2) throw error;
      await delay(100 * (attempt + 1));
    }
  }
}

// The database has already cascaded the account's rows when this hook runs.
export async function removeReportFiles(ownerId: string) {
  const client = await getS3Client();
  const Prefix = ownerId + '/reports/';
  let token: string | undefined;
  do {
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: config.getRequiredObjectStorageConfig().bucketName,
        Prefix,
        ContinuationToken: token,
      }),
    );
    for (const {Key} of page.Contents ?? []) if (Key?.startsWith(Prefix)) await removeWorkbook(Key);
    token = page.NextContinuationToken;
  } while (token);
}
