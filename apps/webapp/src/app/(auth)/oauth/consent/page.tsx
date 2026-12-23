'use client';

import type {McpScope} from '@budgetbuddyde/api';
import {Alert, Box, Button, Grid, Stack, Typography} from '@mui/material';
import {useTranslations} from 'next-intl';
import {useEffect, useState} from 'react';
import {authClient} from '@/authClient';
import {Brand} from '@/components/Brand';
import {Card} from '@/components/Card';
import {McpScopeList} from '@/components/User/Mcp';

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
    <Grid
      container
      sx={{
        justifyContent: 'center',
      }}
    >
      <Grid size={{xs: 12, md: 4, xl: 3.5}}>
        <Card sx={{py: 3, px: 4}}>
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <Brand logoSize={96} logoStyle={{borderRadius: '5px'}} boxStyle={{mx: 'auto'}} />

            <Typography
              variant={'h5'}
              sx={{
                textAlign: 'center',
                fontWeight: 'bolder',
                mt: 2,
              }}
            >
              {t('ask')}
            </Typography>
          </Box>

          <Stack spacing={2} sx={{mt: 2, overflowWrap: 'anywhere'}}>
            {failed && (
              <Alert severity="error" action={<Button onClick={() => window.location.reload()}>{t('retry')}</Button>}>
                {t('error')}
              </Alert>
            )}
            {preview && (
              <>
                <Box>
                  <Typography variant="h6">{preview.name}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {preview.clientId}
                  </Typography>
                </Box>
                <Typography variant="body2">
                  {t('account')} · {preview.email}
                </Typography>
                <Typography variant="body2">
                  {t('callback')} · {preview.callback}
                </Typography>
                <Box>
                  <Typography variant="subtitle2" sx={{fontWeight: 'bold', mb: 0.5}}>
                    {t('scopes')}
                  </Typography>
                  <McpScopeList scopes={preview.scopes} />
                </Box>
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
        </Card>
      </Grid>
    </Grid>
  );
}
