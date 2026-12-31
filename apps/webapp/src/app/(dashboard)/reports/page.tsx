import {Grid} from '@mui/material';
import {getTranslations} from 'next-intl/server';
import {ContentGrid} from '@/components/Layout/ContentGrid';
import {ReportArchive} from './ReportArchive';

export default async function ReportsPage() {
  const t = await getTranslations('ReportArchive');
  return (
    <ContentGrid title={t('reports')} description={t('intro')}>
      <Grid size={12}>
        <ReportArchive />
      </Grid>
    </ContentGrid>
  );
}
