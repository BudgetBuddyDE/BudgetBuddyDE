'use client';

import {Alert, Button, Checkbox, FormControlLabel, Link, Stack, Typography} from '@mui/material';
import {useTranslations} from 'next-intl';
import React from 'react';
import {apiClient} from '@/apiClient';
import {authClient} from '@/authClient';
import {Card} from '@/components/Card';
import {useSnackbarContext} from '@/components/Snackbar';
import {useLocalePreference} from '@/utils/Formatter/PreferenceContext';

const PRIVACY_POLICY_URL = 'https://budget-buddy.de/privacy';

export const EmailReports = () => {
  const t = useTranslations('Reports');
  const locale = useLocalePreference();
  const {showSnackbar} = useSnackbarContext();
  const {isPending: isSessionPending, data: sessionData} = authClient.useSession();
  const [reportEnabled, setReportEnabled] = React.useState(false);
  const [lastDeliveryAt, setLastDeliveryAt] = React.useState<string | null>(null);
  const [lastDeliveryStatus, setLastDeliveryStatus] = React.useState<'sent' | 'failed' | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const emailVerified = sessionData?.user.emailVerified === true;

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [result, requestError] = await apiClient.backend.preference.get({cache: 'no-store'});
      if (requestError) {
        setLoadError(t('loadError'));
      } else {
        setReportEnabled(result.data.reportEnabled);
        setLastDeliveryAt(result.data.reportLastDeliveryAt);
        setLastDeliveryStatus(result.data.reportLastDeliveryStatus);
      }
    } catch {
      setLoadError(t('loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleToggle = React.useCallback(
    async (nextEnabled: boolean) => {
      if (nextEnabled && !emailVerified) return;
      setSaving(true);
      try {
        const [result, requestError] = await apiClient.backend.preference.update({reportEnabled: nextEnabled});
        if (requestError) throw requestError;
        setReportEnabled(result.data.reportEnabled);
        setLastDeliveryAt(result.data.reportLastDeliveryAt);
        setLastDeliveryStatus(result.data.reportLastDeliveryStatus);
        showSnackbar({message: nextEnabled ? t('savedEnabled') : t('savedDisabled')});
      } catch {
        showSnackbar({
          message: t('saveError'),
          action: (
            <Button color="inherit" size="small" onClick={() => void handleToggle(nextEnabled)}>
              {t('retry')}
            </Button>
          ),
        });
      } finally {
        setSaving(false);
      }
    },
    [emailVerified, showSnackbar, t],
  );

  const formattedDeliveryAt = lastDeliveryAt
    ? new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'}).format(new Date(lastDeliveryAt))
    : null;

  return (
    <Card>
      <Card.Header>
        <div>
          <Card.Title>{t('title')}</Card.Title>
          <Card.Subtitle>{t('description')}</Card.Subtitle>
        </div>
      </Card.Header>
      <Card.Body>
        <Stack spacing={2}>
          {loadError && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => void load()}>
                  {t('retry')}
                </Button>
              }
            >
              {loadError}
            </Alert>
          )}
          {!isSessionPending && !emailVerified && <Alert severity="warning">{t('verifiedEmailRequired')}</Alert>}
          <FormControlLabel
            control={
              <Checkbox
                checked={reportEnabled}
                disabled={loading || saving || Boolean(loadError) || (!emailVerified && !reportEnabled)}
                onChange={event => void handleToggle(event.target.checked)}
              />
            }
            label={t('label')}
          />
          <Typography variant="body2" color="text.secondary">
            {t('consent')}{' '}
            <Link href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
              {t('privacyLink')}
            </Link>
          </Typography>
          {loading && <Typography role="status">{t('loading')}</Typography>}
          <Stack spacing={0.5}>
            <Typography variant="subtitle2">{t('lastDelivery')}</Typography>
            {lastDeliveryStatus || lastDeliveryAt ? (
              <Typography variant="body2">
                {lastDeliveryStatus ? t(lastDeliveryStatus === 'sent' ? 'statusSent' : 'statusFailed') : ''}
                {formattedDeliveryAt ? ` - ${formattedDeliveryAt}` : ''}
              </Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">
                {t('noDelivery')}
              </Typography>
            )}
          </Stack>
        </Stack>
      </Card.Body>
    </Card>
  );
};
