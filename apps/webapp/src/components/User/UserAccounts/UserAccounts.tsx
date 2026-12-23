import {Stack} from '@mui/material';
import {headers} from 'next/headers';
import {getFormatter, getTranslations} from 'next-intl/server';
import {authClient} from '@/authClient';
import {Card} from '@/components/Card';
import {ErrorAlert} from '@/components/ErrorAlert';
import {logger} from '@/logger';
import {AccountList} from './AccountList';
import {createAccountListItems} from './accountListItems';

export const UserAccounts = async () => {
  const [t, format] = await Promise.all([getTranslations('UserAccounts'), getFormatter()]);
  let data: Awaited<ReturnType<typeof authClient.listAccounts>>['data'] | null = null;
  let error: unknown;
  try {
    const result = await authClient.listAccounts({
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
    logger.error('Failed to load user accounts', error instanceof Error ? error : new Error(String(error)));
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

  const accounts = createAccountListItems(data ?? [], date =>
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
        <AccountList accounts={accounts} />
      </Card.Body>
    </Card>
  );
};
