'use client';

import type {McpScope} from '@budgetbuddyde/api';
import {Box} from '@mui/material';
import {useTranslations} from 'next-intl';
import {McpScopeChip} from './McpScopeChip';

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
          <McpScopeChip scope={scope} />
        </Box>
      ))}
    </Box>
  );
};
