import {identify, pseudonym, requestScope} from '@budgetbuddyde/logger/node';
import {headers} from 'next/headers';
import {type NextRequest, NextResponse} from 'next/server';
import {authClient} from '@/authClient';
import {logger} from '@/logger';

export async function GET(_request: NextRequest) {
  return requestScope(async () => {
    const session = await authClient.getSession({
      fetchOptions: {
        headers: await headers(),
      },
    });

    if (session.data?.user.id) identify(pseudonym(session.data.user.id));
    logger.info('Session lookup completed');
    return NextResponse.json(session);
  });
}
