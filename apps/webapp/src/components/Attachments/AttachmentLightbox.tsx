'use client';

import type {TAttachmentWithUrl} from '@budgetbuddyde/api/attachment';
import DownloadRounded from '@mui/icons-material/DownloadRounded';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material';
import {useTranslations} from 'next-intl';
import type React from 'react';
import {useState} from 'react';
import {apiClient} from '@/apiClient';
import {Image} from '@/components/Image';
import {ZoomTransition} from '@/components/Transition';

export type ViewedAttachment = TAttachmentWithUrl & {thumbnail?: string};

/** Props for {@link AttachmentLightbox}. */
export type AttachmentLightboxProps = {
  /** The attachment to display, or `null` to keep the dialog closed. */
  attachment: ViewedAttachment | null;
  /** Called when the dialog should be closed. */
  onClose: () => void;
  /** Called when the user clicks the download button. */
  onDownload: (attachment: TAttachmentWithUrl) => void;
};

/**
 * Full-screen lightbox dialog that displays a single attachment image.
 * The dialog opens whenever `attachment` is non-null and closes via `onClose`.
 */
export const AttachmentLightbox: React.FC<AttachmentLightboxProps> = ({attachment, onClose, onDownload}) => {
  return attachment ? (
    <OpenLightbox key={attachment.id} attachment={attachment} onClose={onClose} onDownload={onDownload} />
  ) : null;
};

function OpenLightbox({attachment, onClose, onDownload}: AttachmentLightboxProps & {attachment: ViewedAttachment}) {
  const t = useTranslations('AttachmentLightbox');
  const [current, setCurrent] = useState<TAttachmentWithUrl>(attachment);
  const [phase, setPhase] = useState<'initial' | 'refreshing' | 'refreshed' | 'fallback' | 'error'>('initial');
  const [loaded, setLoaded] = useState(false);
  const source = phase === 'fallback' ? current.signedUrl : (current.previewSignedUrl ?? current.signedUrl);
  async function refresh() {
    setPhase('refreshing');
    const [response, error] = await apiClient.backend.attachment.getById(attachment.id, undefined, {cache: 'no-store'});
    if (error || !response?.data) {
      setPhase('error');
      return;
    }
    setCurrent(response.data);
    setPhase('refreshed');
  }
  function handleError() {
    if (phase === 'initial') void refresh();
    else if (phase === 'refreshed' && current.previewSignedUrl) setPhase('fallback');
    else setPhase('error');
  }
  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="md"
      fullWidth
      slots={{transition: ZoomTransition}}
      slotProps={{paper: {elevation: 0}}}
    >
      <DialogTitle sx={{display: 'flex', alignItems: 'center'}}>
        <Typography variant="h6" component="span" noWrap sx={{flexGrow: 1, mr: 1}}>
          {attachment.fileName}
        </Typography>
      </DialogTitle>
      <DialogContent sx={{p: 1, textAlign: 'center'}}>
        {phase === 'error' ? (
          <Button onClick={refresh}>{t('retry')}</Button>
        ) : (
          <Box sx={{position: 'relative', display: 'grid', placeItems: 'center', height: '70vh'}}>
            {!loaded &&
              (attachment.thumbnail && attachment.thumbnail !== source ? (
                <Image src={attachment.thumbnail} alt="" fill unoptimized loading="eager" sx={{objectFit: 'contain'}} />
              ) : (
                <CircularProgress />
              ))}
            {phase !== 'refreshing' && (
              <Image
                key={phase}
                src={source}
                alt={current.fileName}
                fill
                unoptimized
                loading="eager"
                fetchPriority="high"
                onLoad={() => setLoaded(true)}
                onError={handleError}
                sx={{objectFit: 'contain', opacity: loaded ? 1 : 0, borderRadius: 4}}
              />
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button startIcon={<DownloadRounded />} onClick={() => onDownload(current)}>
          {t('download')}
        </Button>
        <Button onClick={onClose}>{t('close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
