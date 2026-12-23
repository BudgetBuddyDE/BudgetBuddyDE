import {Stack} from '@mui/material';
import {headers} from 'next/headers';
import {getFormatter, getTranslations} from 'next-intl/server';
import {authClient} from '@/authClient';
import {Card} from '@/components/Card';
import {ErrorAlert} from '@/components/ErrorAlert';
import {logger} from '@/logger';
import {RevokeSessionsButton} from './RevokeSessionsBtn';
import {SessionList} from './SessionList';
import {createSessionListItems} from './sessionListItems';

export const UserSessions = async () => {
  const [t, format] = await Promise.all([getTranslations('UserSessions'), getFormatter()]);
  let data: Awaited<ReturnType<typeof authClient.listSessions>>['data'] | null = null;
  let error: unknown;
  try {
    const result = await authClient.listSessions({
      fetchOptions: {
        headers: await headers(),
      },
    });
    data = result.data;
    error = result.error;
  } catch (cause) {
    error = cause;
  }

  if (error) {
    logger.error('Failed to load user sessions', error instanceof Error ? error : new Error(String(error)));
    return (
      <Card sx={{px: 0}}>
        <Card.Header sx={{px: 2}}>
          <Stack>
            <Card.Title>{t('title')}</Card.Title>
            <Card.Subtitle>{t('description')}</Card.Subtitle>
          </Stack>
        </Card.Header>
        <Card.Body>
          <ErrorAlert error={t('loadError')} sx={{mx: 2, mb: 2}} />
        </Card.Body>
      </Card>
    );
  }

  const sessions = createSessionListItems(data ?? [], date =>
    format.dateTime(date, {year: 'numeric', month: '2-digit', day: '2-digit'}),
  );
  return (
    <Card sx={{px: 0}}>
      <Card.Header sx={{px: 2}}>
        <Stack>
          <Card.Title>{t('title')}</Card.Title>
          <Card.Subtitle>{t('description')}</Card.Subtitle>
        </Stack>
      </Card.Header>
      <Card.Body>
        <SessionList sessions={sessions} />
      </Card.Body>
      <Card.Footer sx={{px: 2, display: 'flex', justifyContent: 'flex-end'}}>
        <RevokeSessionsButton />
      </Card.Footer>
    </Card>
  );
};
