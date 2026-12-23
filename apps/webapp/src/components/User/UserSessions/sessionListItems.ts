import type {Session} from 'better-auth';

export type SessionListInput = Pick<Session, 'id' | 'token' | 'userAgent' | 'ipAddress' | 'createdAt' | 'expiresAt'>;

export type SessionListItem = {
  id: string;
  token: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAtLabel: string;
  expiresAtLabel: string;
};

export function createSessionListItems(
  sessions: readonly SessionListInput[],
  formatDate: (date: Date) => string,
): SessionListItem[] {
  return sessions.map(session => ({
    id: session.id,
    token: session.token,
    userAgent: session.userAgent ?? null,
    ipAddress: session.ipAddress ?? null,
    createdAtLabel: formatDate(new Date(session.createdAt)),
    expiresAtLabel: formatDate(new Date(session.expiresAt)),
  }));
}
