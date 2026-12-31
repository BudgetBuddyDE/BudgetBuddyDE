'use client';

import type {TReportJob, TReportRequest, TReportArchive} from '@budgetbuddyde/api/reports';
import ArrowDownwardRounded from '@mui/icons-material/ArrowDownwardRounded';
import ExpandMore from '@mui/icons-material/ExpandMore';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControlLabel,
  Link,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import {useLocale, useTranslations} from 'next-intl';
import React from 'react';
import {apiClient} from '@/apiClient';
import {authClient} from '@/authClient';
import {useSnackbarContext} from '@/components/Snackbar';
import {clearArchive, loadArchive} from '@/lib/features/reports/reportSlice';
import {useAppDispatch, useAppSelector} from '@/lib/hooks';

function localMonth(timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {timeZone, month: '2-digit', year: 'numeric'}).formatToParts(
    new Date(),
  );
  return parts.find(x => x.type === 'year')?.value + '-' + parts.find(x => x.type === 'month')?.value;
}
function monthName(key: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {month: 'long', year: 'numeric', timeZone: 'UTC'}).format(
    new Date(key + '-01T12:00:00Z'),
  );
}
const active = (job: TReportJob) => job.status === 'queued' || job.status === 'running' || job.mailStatus === 'sending';

export function ReportArchive() {
  const {data: session, isPending} = authClient.useSession();
  const t = useTranslations('ReportArchive');
  const settings = useTranslations('Reports');
  const dispatch = useAppDispatch();
  const [pref, setPref] = React.useState<{ownerId: string; enabled: boolean; month: string}>();
  const [failed, setFailed] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const revision = React.useRef(0);
  const owner = session?.user.id;
  const refresh = React.useCallback(
    async (enable = false) => {
      const id = ++revision.current;
      setFailed(false);
      setSaving(enable);
      const [result, error] = enable
        ? await apiClient.backend.preference.update({reportsEnabled: true})
        : await apiClient.backend.preference.get({cache: 'no-store'});
      if (id !== revision.current) return;
      setSaving(false);
      if (error || result.data.ownerId !== owner) {
        setFailed(true);
        if (!enable) {
          setPref(undefined);
          dispatch(clearArchive());
        }
        return;
      }
      if (!result.data.reportsEnabled) dispatch(clearArchive());
      setPref({
        ownerId: result.data.ownerId,
        enabled: result.data.reportsEnabled,
        month: localMonth(result.data.timeZone),
      });
    },
    [dispatch, owner],
  );
  React.useEffect(() => {
    if (!owner) return;
    void refresh();
    const focus = () => {
      void refresh();
    };
    window.addEventListener('focus', focus);
    return () => {
      revision.current++;
      dispatch(clearArchive());
      window.removeEventListener('focus', focus);
    };
  }, [owner, refresh, dispatch]);
  if (!isPending && pref?.ownerId === owner && pref?.enabled)
    return <ArchiveView key={owner} current={pref.month} verified={session?.user.emailVerified === true} />;
  return (
    <Stack spacing={2}>
      {failed && (
        <Alert
          severity="error"
          action={
            <Button onClick={() => void refresh(pref?.ownerId === owner && pref?.enabled === false)}>
              {settings('retry')}
            </Button>
          }
        >
          {t('saveFailure')}
        </Alert>
      )}
      {pref && pref.ownerId === owner && !pref.enabled ? (
        <Alert severity="info" sx={{p: 3}}>
          <Stack spacing={2} sx={{alignItems: 'flex-start'}}>
            <Typography>{t('activateText')}</Typography>
            <Button variant="contained" disabled={saving} onClick={() => void refresh(true)}>
              {t('feature')}
            </Button>
          </Stack>
        </Alert>
      ) : (
        !failed && <CircularProgress />
      )}
    </Stack>
  );
}

function ArchiveView({current, verified}: {current: string; verified: boolean}) {
  const locale = useLocale();
  const t = useTranslations('ReportArchive');
  const r = useTranslations('Reports');
  const dispatch = useAppDispatch();
  const {showSnackbar} = useSnackbarContext();
  const {archive, failed} = useAppSelector(state => state.reports);
  const [pages, setPages] = React.useState<string[]>([]);
  const [month, setMonth] = React.useState(current.slice(5));
  const [year, setYear] = React.useState(current.slice(0, 4));
  const [send, setSend] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [job, setJob] = React.useState<TReportJob>();
  const [expanded, setExpanded] = React.useState<string>();
  const [retry, setRetry] = React.useState<TReportRequest>();
  const periodKey = year + '-' + month;
  const before = pages.at(-1);
  const listed = archive?.jobs.find(entry => entry.id === job?.id);
  const latest =
    job && active(job) && listed && !active(listed) ? listed : (job ?? archive?.jobs.find(active) ?? archive?.jobs[0]);
  const polling = archive?.jobs.some(active) || !!(latest && active(latest));
  const load = React.useCallback(() => {
    void dispatch(loadArchive(before));
  }, [dispatch, before]);
  React.useEffect(() => {
    load();
    return () => {
      dispatch(clearArchive());
    };
  }, [dispatch, load]);
  React.useEffect(() => {
    if (!polling || failed) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (job && active(job) && latest && active(latest)) {
        const [response, error] = await apiClient.backend.reports.job(job.id);
        if (cancelled) return;
        if (!error) setJob(response.data);
      }
      load();
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [archive, job, latest, polling, failed, load]);

  function submit() {
    const sendEmail = send && verified;
    // A lost response can mean the server already queued the email.
    const input =
      retry && retry.periodKey === periodKey && retry.sendEmail === sendEmail
        ? retry
        : {periodKey, sendEmail, requestId: crypto.randomUUID()};
    void create(input);
  }

  async function create(input: TReportRequest) {
    if (busy) return;
    setBusy(true);
    setRetry(undefined);
    try {
      const [response, error] = await apiClient.backend.reports.create(input);
      if (error) throw error;
      setJob(response.data);
      setExpanded(input.periodKey);
      if (before) setPages([]);
      else load();
    } catch {
      setRetry(input);
    } finally {
      setBusy(false);
    }
  }
  async function download(id: string) {
    const [result, error] = await apiClient.backend.reports.download(id);
    if (error) {
      showSnackbar({
        message: t('downloadError'),
        action: (
          <Button color="inherit" onClick={() => void download(id)}>
            {r('retry')}
          </Button>
        ),
      });
      return;
    }
    window.location.assign(result.data.url);
  }
  const groups = Object.groupBy(archive?.versions ?? [], v => v.periodKey);
  const pending = latest && active(latest);
  const invalid = !/^[0-9]{4}$/.test(year) || Number(year) < 1 || periodKey > current;
  return (
    <Stack spacing={3}>
      <Paper variant="outlined" sx={{p: {xs: 2, sm: 3}}}>
        <Stack spacing={2}>
          <Stack direction={{xs: 'column', sm: 'row'}} sx={{gap: 2, alignItems: {sm: 'center'}}}>
            <TextField
              select
              label={t('month')}
              value={month}
              onChange={event => setMonth(event.target.value)}
              sx={{flex: 1}}
            >
              {Array.from({length: 12}, (_, i) => (
                <MenuItem
                  key={i}
                  value={String(i + 1).padStart(2, '0')}
                  disabled={year === current.slice(0, 4) && i + 1 > Number(current.slice(5))}
                >
                  {new Intl.DateTimeFormat(locale, {month: 'long'}).format(new Date(2020, i, 1))}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              type="number"
              label={t('year')}
              value={year}
              error={invalid}
              onChange={event => setYear(event.target.value)}
              slotProps={{htmlInput: {min: 1, max: Number(current.slice(0, 4))}}}
            />
            <Button variant="contained" disabled={invalid || busy || Boolean(pending)} onClick={submit}>
              {busy ? t('busy') : t('create')}
            </Button>
          </Stack>
          <Stack
            direction={{xs: 'column', md: 'row'}}
            sx={{justifyContent: 'space-between', alignItems: {md: 'center'}}}
          >
            <FormControlLabel
              control={
                <Checkbox
                  disabled={!verified || busy}
                  checked={send && verified}
                  onChange={event => setSend(event.target.checked)}
                />
              }
              label={t('send')}
            />
            <Link href="/settings/reports">{t('settings')}</Link>
          </Stack>
          {!verified && (
            <Typography variant="body2" color="text.secondary">
              {r('verifiedEmailRequired')}
            </Typography>
          )}
        </Stack>
      </Paper>
      {retry && retry.periodKey === periodKey && retry.sendEmail === (send && verified) && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" onClick={() => void create(retry)}>
              {r('retry')}
            </Button>
          }
        >
          {t('requestError')}
        </Alert>
      )}
      {latest && (
        <Alert
          severity={
            latest.status === 'failed' || latest.mailStatus === 'failed' || latest.mailStatus === 'unknown'
              ? 'warning'
              : pending
                ? 'info'
                : 'success'
          }
          action={
            latest.reportId && (
              <Button color="inherit" onClick={() => void download(latest.reportId!)}>
                {t('download')}
              </Button>
            )
          }
        >
          {monthName(latest.periodKey, locale)} ·{' '}
          {latest.status === 'failed'
            ? t('failed')
            : latest.status === 'ready'
              ? t(latest.reused ? 'reused' : 'ready')
              : t('pending')}
          {latest.mailStatus &&
            ' · ' +
              t(
                ({failed: 'mailError', unknown: 'mailUnknown', sent: 'sent', sending: 'sending'} as const)[
                  latest.mailStatus
                ],
              )}
        </Alert>
      )}
      <Box>
        <Typography variant="h6" component="h2" sx={{mb: 1.5}}>
          {t('archive')}
        </Typography>
        {failed ? (
          <Alert severity="error" action={<Button onClick={load}>{r('retry')}</Button>}>
            {t('error')}
          </Alert>
        ) : !archive ? (
          <CircularProgress />
        ) : !archive.versions.length ? (
          <Typography color="text.secondary">{t('empty')}</Typography>
        ) : (
          Object.entries(groups).map(([key, rows], i) => (
            <Accordion
              key={key}
              variant="outlined"
              disableGutters
              expanded={expanded === undefined ? i === 0 : expanded === key}
              onChange={(_, open) => setExpanded(open ? key : '')}
            >
              <AccordionSummary expandIcon={<ExpandMore />}>
                <Stack direction="row" sx={{gap: 1, alignItems: 'center'}}>
                  <Typography sx={{fontWeight: 600}}>{monthName(key, locale)}</Typography>
                  <Chip size="small" label={rows?.length} />
                  {key === current && <Chip size="small" label={t('current')} />}
                </Stack>
              </AccordionSummary>
              <AccordionDetails sx={{p: 0}}>
                {rows?.map(v => (
                  <VersionRow
                    key={v.id}
                    row={v}
                    selected={latest?.reportId === v.id}
                    download={() => void download(v.id)}
                  />
                ))}
              </AccordionDetails>
            </Accordion>
          ))
        )}
      </Box>
      <Stack direction="row" sx={{justifyContent: 'space-between'}}>
        <Button
          disabled={!pages.length}
          onClick={() => {
            setExpanded(undefined);
            setPages(p => p.slice(0, -1));
          }}
        >
          {t('newer')}
        </Button>
        <Button
          disabled={!archive?.next}
          onClick={() => {
            setExpanded(undefined);
            if (archive?.next) setPages(p => [...p, archive.next!]);
          }}
        >
          {t('older')}
        </Button>
      </Stack>
    </Stack>
  );
}

function VersionRow({
  row,
  selected,
  download,
}: {
  row: TReportArchive['versions'][number];
  selected: boolean;
  download: () => void;
}) {
  const t = useTranslations('ReportArchive');
  const locale = useLocale();
  const money = new Intl.NumberFormat(locale, {style: 'currency', currency: row.currency});
  const date = new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeStyle: 'short'});
  return (
    <Box sx={{borderTop: 1, borderColor: 'divider', p: 2, bgcolor: selected ? 'action.selected' : undefined}}>
      <Stack
        direction={{xs: 'column', md: 'row'}}
        sx={{justifyContent: 'space-between', alignItems: {md: 'center'}, gap: 1}}
      >
        <Box>
          <Stack direction="row" sx={{gap: 1, alignItems: 'center'}}>
            <Typography sx={{fontWeight: 600}}>{t('created', {version: row.version})}</Typography>
            <Chip size="small" variant="outlined" label={t(row.source)} />
          </Stack>
          <Typography color="text.secondary" variant="caption">
            {t('generated', {date: date.format(new Date(row.createdAt))})} ·{' '}
            {t('dataAt', {date: date.format(new Date(row.dataAt))})} · {Math.ceil(row.bytes / 1024)} KB
          </Typography>
        </Box>
        <Button variant="outlined" startIcon={<ArrowDownwardRounded />} onClick={download}>
          {t('download')}
        </Button>
      </Stack>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: {xs: 'repeat(2,minmax(0,1fr))', md: 'repeat(4,minmax(0,1fr))'},
          gap: 2,
          mt: 2,
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {(['count', 'income', 'expenses', 'balance'] as const).map(field => (
          <Box key={field}>
            <Typography color="text.secondary" variant="body2">
              {t(field)}
            </Typography>
            <Typography sx={{fontWeight: 600, overflowWrap: 'anywhere'}}>
              {field === 'count' ? row.transactionCount : money.format(row[field])}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
