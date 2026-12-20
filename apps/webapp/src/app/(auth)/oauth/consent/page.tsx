'use client';
import type {McpScope} from '@budgetbuddyde/api';
import {Alert, Button, Paper, Stack, Typography} from '@mui/material';
import {useTranslations} from 'next-intl';
import {useEffect, useState} from 'react';
import {authClient} from '@/authClient';

type Preview = {name: string; clientId: string; email: string; callback: string; scopes: McpScope[]};
export default function ConsentPage() {
  const t = useTranslations('Mcp');
  const [preview, setPreview] = useState<Preview>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    authClient
      .$fetch<Preview>('/mcp/preview', {method: 'POST', body: {query: window.location.search}})
      .then(({data, error}) => {
        if (active && error?.status === 401 && new URLSearchParams(window.location.search).has('sig')) {
          window.location.replace('/sign-in' + window.location.search);
          return;
        }
        if (active && data) setPreview(data);
        else if (active) setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);
  async function decide(accept: boolean) {
    setPending(true);
    try {
      const {data} = await authClient.oauth2.consent({accept});
      if (data?.redirect && data.url) {
        window.location.assign(data.url);
        return;
      }
    } catch {
      /* Keep the signed query for a retry. */
    }
    setFailed(true);
    setPending(false);
  }
  return (
    <Stack component={Paper} spacing={2} sx={{mx: 'auto', maxWidth: 540, p: 3, overflowWrap: 'anywhere'}}>
      <Typography variant="h5" component="h1">
        {t('ask')}
      </Typography>
      {failed && (
        <Alert severity="error" action={<Button onClick={() => window.location.reload()}>{t('retry')}</Button>}>
          {t('error')}
        </Alert>
      )}
      {preview && (
        <>
          <Typography variant="h6">{preview.name}</Typography>
          <Typography>{preview.clientId}</Typography>
          <Typography>
            {t('account')} · {preview.email}
          </Typography>
          <Typography>
            {t('callback')} · {preview.callback}
          </Typography>
          <ul>
            {preview.scopes.map(scope => (
              <li key={scope}>{t(scope)}</li>
            ))}
          </ul>
          <Stack direction="row" spacing={2} sx={{justifyContent: 'flex-end'}}>
            <Button disabled={pending} onClick={() => decide(false)}>
              {t('deny')}
            </Button>
            <Button disabled={pending} variant="contained" onClick={() => decide(true)}>
              {t('allow')}
            </Button>
          </Stack>
        </>
      )}
    </Stack>
  );
}
