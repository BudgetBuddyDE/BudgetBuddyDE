'use client';
import type {McpScope} from '@budgetbuddyde/api';
import {Alert, Button, Paper, Stack, Typography} from '@mui/material';
import {useTranslations} from 'next-intl';
import {useEffect, useState} from 'react';
import {authClient} from '@/authClient';

type Connection = {id: string; clientId: string; name: string | null; scopes: McpScope[]; createdAt: string};
export default function ConnectionsPage() {
  const t = useTranslations('Mcp');
  const [rows, setRows] = useState<Connection[]>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    authClient
      .$fetch<Connection[]>('/mcp')
      .then(({data}) => {
        if (!active) return;
        if (data) setRows(data);
        setFailed(!data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [version]);
  async function revoke(id: string) {
    setPending(true);
    try {
      const {data} = await authClient.$fetch<{revoked: boolean}>('/mcp/revoke', {method: 'POST', body: {id}});
      if (data?.revoked) setRows(list => list?.filter(row => row.id !== id));
      setFailed(!data?.revoked);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h1">
        {t('title')}
      </Typography>
      {rows?.some(row => row.scopes.includes('mcp:attachments')) && <Alert severity="info">{t('expiry')}</Alert>}
      {failed && (
        <Alert severity="error" action={<Button onClick={() => setVersion(v => v + 1)}>{t('retry')}</Button>}>
          {t('error')}
        </Alert>
      )}
      {rows?.length === 0 && <Typography>{t('empty')}</Typography>}
      {rows?.map(row => (
        <Stack component={Paper} key={row.id} sx={{p: 2, overflowWrap: 'anywhere'}} spacing={1}>
          <Typography variant="h6">{row.name ?? row.clientId}</Typography>
          <Typography>
            {row.clientId} · {new Date(row.createdAt).toLocaleString()}
          </Typography>
          <ul>
            {row.scopes.map(scope => (
              <li key={scope}>{t(scope)}</li>
            ))}
          </ul>
          <Button color="error" disabled={pending} onClick={() => revoke(row.id)}>
            {t('revoke')}
          </Button>
        </Stack>
      ))}
    </Stack>
  );
}
