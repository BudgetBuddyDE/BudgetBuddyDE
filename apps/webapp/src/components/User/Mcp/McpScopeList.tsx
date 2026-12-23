'use client';

import type {McpScope} from '@budgetbuddyde/api';
import {Box, Stack, Typography} from '@mui/material';
import {useTranslations} from 'next-intl';
import {McpScopeChip} from './McpScopeChip';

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
            <McpScopeChip scope={scope} />
            <Typography variant="body2">{t(scope)}</Typography>
          </Stack>
        </Box>
      ))}
    </Box>
  );
};
