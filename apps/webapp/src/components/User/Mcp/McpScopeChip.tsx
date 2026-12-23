'use client';

import {type McpScope} from '@budgetbuddyde/api';
import {Box} from '@mui/material';
import {useTranslations} from 'next-intl';

export type McpScopeChipProps = {
  scope: McpScope;
  showLabel?: boolean;
};

export const McpScopeChip: React.FC<McpScopeChipProps> = ({scope, showLabel = false}) => {
  const t = useTranslations('Mcp');
  return (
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
      {showLabel ? t(scope) : scope}
    </Box>
  );
};
