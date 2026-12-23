'use client';

import type {McpScope} from '@budgetbuddyde/api';
import {WarningRounded} from '@mui/icons-material';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Divider,
  Stack,
  Typography,
} from '@mui/material';
import {useTranslations} from 'next-intl';
import {useEffect, useState} from 'react';
import {authClient} from '@/authClient';
import {Card} from '@/components/Card';
import {Formatter} from '@/utils/Formatter';
import {McpScopeChips} from './McpScopeChips';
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
    <Stack spacing={2} sx={{overflowWrap: 'anywhere'}}>
      <Card>
        <Card.Header>
          <Stack>
            <Card.Title component="h2">
              {t('title')} ({rows?.length})
            </Card.Title>
            <Card.Subtitle component="p">{t('description')}</Card.Subtitle>
          </Stack>
        </Card.Header>
        <Card.Body>
          {rows?.some(row => row.scopes.includes('mcp:attachments')) && (
            <Alert severity="info" sx={{mb: 1}}>
              {t('expiry')}
            </Alert>
          )}
          {failed && (
            <Alert
              severity="error"
              action={
                <Button onClick={() => setVersion(v => v + 1)} sx={{mb: 1}}>
                  {t('retry')}
                </Button>
              }
            >
              {t('error')}
            </Alert>
          )}
          {rows?.length === 0 && <Typography>{t('empty')}</Typography>}
          {rows?.map(row => (
            <Accordion
              disableGutters
              key={row.id}
              sx={{'&:before': {display: 'none'}, borderRadius: 2, boxShadow: 'unset'}}
            >
              <AccordionSummary
                id={`mcp-connection-${row.id}-header`}
                aria-controls={`mcp-connection-${row.id}-details`}
                expandIcon={<ExpandMoreRounded />}
              >
                <Box>
                  <Typography variant="h6">{row.name ?? row.clientId}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {row.clientId} · {Formatter.date.formatWithPattern(row.createdAt, 'dd.MM.yyyy HH:mm')}
                  </Typography>
                </Box>
              </AccordionSummary>
              <AccordionDetails>
                <Stack spacing={2}>
                  <Box>
                    <Typography variant="subtitle2" sx={{fontWeight: 'bold', mb: 0.5}}>
                      {t('scopes')}
                    </Typography>
                    <McpScopeList scopes={row.scopes} />
                  </Box>
                  <Divider />
                  <Box>
                    <McpScopeChips scopes={row.scopes} />
                  </Box>
                  <Box>
                    <Button
                      color="warning"
                      disabled={pending}
                      startIcon={<WarningRounded />}
                      onClick={() => revoke(row.id)}
                    >
                      {t('revoke')}
                    </Button>
                  </Box>
                </Stack>
              </AccordionDetails>
            </Accordion>
          ))}
        </Card.Body>
      </Card>
    </Stack>
  );
};
