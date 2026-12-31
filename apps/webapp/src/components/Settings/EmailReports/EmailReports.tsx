'use client';

import {Alert, Box, Button, Checkbox, FormControlLabel, Link, Stack, Typography} from '@mui/material';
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
  const a = useTranslations('ReportArchive');
  const [enabled, setEnabled] = React.useState(false);
  const locale = useLocalePreference();
  const {showSnackbar} = useSnackbarContext();
  const {isPending: isSessionPending, data: sessionData} = authClient.useSession();
  const [reportEmailsEnabled, setEmailsEnabled] = React.useState(false);
  const [lastDeliveryAt, setLastDeliveryAt] = React.useState<string | null>(null);
  const [lastDeliveryStatus, setLastDeliveryStatus] = React.useState<'sent' | 'failed' | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const consentDescriptionId = React.useId();

  const emailVerified = sessionData?.user.emailVerified === true;
  // Loading, saving and retrying are mutually exclusive. Invalidate stale snackbar actions on each request.
  const revision = React.useRef(0);
  const verified = React.useRef(emailVerified);
  React.useEffect(() => {
    verified.current = emailVerified;
  }, [emailVerified]);

  const load = React.useCallback(async () => {
    const request = ++revision.current;
    setLoading(true);
    setSaving(false);
    setLoadError(null);
    try {
      const [result, error] = await apiClient.backend.preference.get({cache: 'no-store'});
      if (error) throw error;
      if (request !== revision.current) return;
      setEnabled(result.data.reportsEnabled);
      setEmailsEnabled(result.data.reportEmailsEnabled);
      setLastDeliveryAt(result.data.reportLastDeliveryAt);
      setLastDeliveryStatus(result.data.reportLastDeliveryStatus);
    } catch {
      if (request === revision.current) setLoadError(t('loadError'));
    } finally {
      if (request === revision.current) setLoading(false);
    }
  }, [t]);

  React.useEffect(() => {
    void load();
    return () => {
      revision.current += 1;
    };
  }, [load, sessionData?.user.id]);

  async function handleToggle(nextEnabled: boolean, feature = false) {
    if (saving || (!feature && nextEnabled && !verified.current)) return;
    const attempt = ++revision.current;
    setSaving(true);
    try {
      const [result, error] = await apiClient.backend.preference.update(
        feature ? {reportsEnabled: nextEnabled} : {reportEmailsEnabled: nextEnabled},
      );
      if (error) throw error;
      if (attempt !== revision.current) return;
      setEnabled(result.data.reportsEnabled);
      setEmailsEnabled(result.data.reportEmailsEnabled);
      setLastDeliveryAt(result.data.reportLastDeliveryAt);
      setLastDeliveryStatus(result.data.reportLastDeliveryStatus);
      showSnackbar({
        message: feature
          ? a(result.data.reportsEnabled ? 'enabled' : 'disabled')
          : result.data.reportEmailsEnabled
            ? t('savedEnabled')
            : t('savedDisabled'),
      });
    } catch {
      if (attempt !== revision.current) return;
      showSnackbar({
        message: feature ? a('saveFailure') : t('saveError'),
        action: (
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              if (attempt === revision.current) void handleToggle(nextEnabled, feature);
            }}
          >
            {t('retry')}
          </Button>
        ),
      });
    } finally {
      if (attempt === revision.current) setSaving(false);
    }
  }

  const formattedDeliveryAt = React.useMemo(() => {
    if (!lastDeliveryAt) return null;
    const date = new Date(lastDeliveryAt);
    if (Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'}).format(date);
  }, [lastDeliveryAt, locale]);

  const showLoading = loading || (isSessionPending && !loadError);
  const controlsReady = !loading && !isSessionPending && !loadError;

  return (
    <Card>
      <Card.Header>
        <Box sx={{minWidth: 0}}>
          <Card.Title>{t('title')}</Card.Title>
          <Card.Subtitle>{a('settingsDescription')}</Card.Subtitle>
        </Box>
      </Card.Header>
      <Card.Body>
        <Stack spacing={2} sx={{minWidth: 0}}>
          {loadError && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => void load()} sx={{whiteSpace: 'nowrap'}}>
                  {t('retry')}
                </Button>
              }
              sx={{'& .MuiAlert-message': {minWidth: 0, overflowWrap: 'anywhere'}}}
            >
              {loadError}
            </Alert>
          )}
          {!isSessionPending && !emailVerified && (
            <Alert severity="warning" sx={{'& .MuiAlert-message': {minWidth: 0, overflowWrap: 'anywhere'}}}>
              {t('verifiedEmailRequired')}
            </Alert>
          )}
          {showLoading && (
            <Typography role="status" variant="body2" color="text.secondary">
              {t('loading')}
            </Typography>
          )}
          {controlsReady && (
            <>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={enabled}
                    disabled={saving}
                    onChange={event => void handleToggle(event.target.checked, true)}
                  />
                }
                label={a('feature')}
              />
              {enabled && (
                <Typography variant="body2" color="text.secondary">
                  {a('disableText')}
                </Typography>
              )}
              <Link href="/reports">{a('view')}</Link>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={reportEmailsEnabled}
                    disabled={!enabled || saving || (!emailVerified && !reportEmailsEnabled)}
                    onChange={event => void handleToggle(event.target.checked)}
                    slotProps={{input: {'aria-describedby': consentDescriptionId}}}
                  />
                }
                label={t('label')}
              />
              {saving && (
                <Typography role="status" variant="body2" color="text.secondary">
                  {t('saving')}
                </Typography>
              )}
              <Typography
                id={consentDescriptionId}
                variant="body2"
                color="text.secondary"
                sx={{overflowWrap: 'anywhere'}}
              >
                {t('consent')}{' '}
                <Link href={PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
                  {t('privacyLink')}
                </Link>
              </Typography>
              <Stack spacing={0.5} sx={{minWidth: 0}}>
                <Typography variant="subtitle2">{t('lastDelivery')}</Typography>
                {lastDeliveryStatus || formattedDeliveryAt ? (
                  <Stack
                    direction={{xs: 'column', sm: 'row'}}
                    spacing={{xs: 0.5, sm: 2}}
                    sx={{alignItems: {xs: 'flex-start', sm: 'baseline'}, flexWrap: 'wrap'}}
                  >
                    {lastDeliveryStatus && (
                      <Typography variant="body2" color={lastDeliveryStatus === 'failed' ? 'error' : 'text.primary'}>
                        {lastDeliveryStatus === 'sent' ? t('statusSent') : t('statusFailed')}
                      </Typography>
                    )}
                    {formattedDeliveryAt && (
                      <Typography variant="body2" color="text.secondary" sx={{overflowWrap: 'anywhere'}}>
                        {t('lastSuccessfulDelivery', {date: formattedDeliveryAt})}
                      </Typography>
                    )}
                  </Stack>
                ) : (
                  <Typography variant="body2" color="text.secondary">
                    {t('noDelivery')}
                  </Typography>
                )}
              </Stack>
            </>
          )}
        </Stack>
      </Card.Body>
    </Card>
  );
};
