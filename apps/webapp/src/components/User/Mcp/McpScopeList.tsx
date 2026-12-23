'use client';

import type {McpScope} from '@budgetbuddyde/api';
import {Box, Stack, Typography} from '@mui/material';
import {useTranslations} from 'next-intl';

export type McpScopeListProps = {
  scopes: readonly McpScope[];
};

export const McpScopeList: React.FC<McpScopeListProps> = ({scopes}) => {
  const t = useTranslations('Mcp');
  return (
    <Box component="ul" sx={{m: 0, pl: 2.5, display: 'grid', gap: 0.75}}>
      {scopes.map(scope => (
        <Box component="li" key={scope}>
          <Stack direction="row" spacing={1} sx={{alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5}}>
            <Typography variant="body2">{t(scope)}</Typography>
            <Box
              component="code"
              sx={{
                px: 0.75,
                py: 0.25,
                borderRadius: 0.75,
                bgcolor: 'action.hover',
                fontFamily: 'monospace',
                fontSize: '0.75rem',
              }}
            >
              {scope}
            </Box>
          </Stack>
        </Box>
      ))}
    </Box>
  );
};
