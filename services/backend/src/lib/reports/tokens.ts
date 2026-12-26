import {createHmac, timingSafeEqual} from 'node:crypto';

const TOKEN_PURPOSE = 'report-unsubscribe';

interface IUnsubscribeTokenPayload {
  userId: string;
  purpose: typeof TOKEN_PURPOSE;
  issuedAt: string;
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('base64url');
}

/** Creates a long-lived signed token; old report emails must remain unsubscribable. */
export function createUnsubscribeToken(userId: string, secret: string, issuedAt = new Date()): string {
  const payload: IUnsubscribeTokenPayload = {
    userId,
    purpose: TOKEN_PURPOSE,
    issuedAt: issuedAt.toISOString(),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${encoded}.${sign(encoded, secret)}`;
}

/** Verifies the token signature and returns the owner ID, or null for any invalid token. */
export function verifyUnsubscribeToken(token: string | undefined, secret: string | undefined): string | null {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const [encoded, signature] = parts;
  const expected = Buffer.from(sign(encoded, secret), 'base64url');
  let actual: Buffer;
  try {
    actual = Buffer.from(signature, 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const payload = parsed as Partial<IUnsubscribeTokenPayload>;
    if (
      typeof payload.userId !== 'string' ||
      payload.userId.length === 0 ||
      payload.purpose !== TOKEN_PURPOSE ||
      typeof payload.issuedAt !== 'string' ||
      Number.isNaN(Date.parse(payload.issuedAt))
    ) {
      return null;
    }
    return payload.userId;
  } catch {
    return null;
  }
}
