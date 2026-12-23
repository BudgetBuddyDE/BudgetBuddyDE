'use client';

import type {McpScope} from '@budgetbuddyde/api';
import {Box, Chip} from '@mui/material';
import {useTranslations} from 'next-intl';

export type McpScopeChipsProps = {
  scopes: readonly McpScope[];
};

export const McpScopeChips: React.FC<McpScopeChipsProps> = ({scopes}) => {
  const t = useTranslations('Mcp');
  return (
    <Box
      component="ul"
      aria-label={t('scopes')}
      sx={{m: 0, p: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 1}}
    >
      {scopes.map(scope => (
        <Box component="li" key={scope}>
          <Chip label={scope} size="small" variant="outlined" title={t(scope)} />
        </Box>
      ))}
    </Box>
  );
};
