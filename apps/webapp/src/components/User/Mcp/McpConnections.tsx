'use client';

import type {McpScope} from '@budgetbuddyde/api';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import {useTranslations} from 'next-intl';
import {useEffect, useState} from 'react';
import {authClient} from '@/authClient';
import {McpScopeList} from './McpScopeList';

export type McpConnection = {
  id: string;
  clientId: string;
  name: string | null;
  scopes: McpScope[];
  createdAt: string;
};

export const McpConnections: React.FC = () => {
  const t = useTranslations('Mcp');
  const [rows, setRows] = useState<McpConnection[]>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    authClient
      .$fetch<McpConnection[]>('/mcp')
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
    <Accordion disableGutters sx={{'&:before': {display: 'none'}, borderRadius: 2, boxShadow: 'unset'}}>
      <AccordionSummary expandIcon={<ExpandMoreRounded />}>
        <Box>
          <Typography variant="subtitle1" component="h2" sx={{fontWeight: 'bold'}}>
            {t('title')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('description')}
          </Typography>
        </Box>
      </AccordionSummary>
      <AccordionDetails>
        <Stack spacing={2}>
          {rows?.some(row => row.scopes.includes('mcp:attachments')) && <Alert severity="info">{t('expiry')}</Alert>}
          {failed && (
            <Alert severity="error" action={<Button onClick={() => setVersion(v => v + 1)}>{t('retry')}</Button>}>
              {t('error')}
            </Alert>
          )}
          {rows?.length === 0 && <Typography>{t('empty')}</Typography>}
          {rows?.map(row => (
            <Stack component={Paper} variant="outlined" key={row.id} sx={{p: 2, overflowWrap: 'anywhere'}} spacing={1}>
              <Typography variant="h6">{row.name ?? row.clientId}</Typography>
              <Typography variant="body2" color="text.secondary">
                {row.clientId} · {new Date(row.createdAt).toLocaleString()}
              </Typography>
              <Box>
                <Typography variant="subtitle2" sx={{fontWeight: 'bold', mb: 0.5}}>
                  {t('scopes')}
                </Typography>
                <McpScopeList scopes={row.scopes} />
              </Box>
              <Box>
                <Button color="error" disabled={pending} onClick={() => revoke(row.id)}>
                  {t('revoke')}
                </Button>
              </Box>
            </Stack>
          ))}
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
};
