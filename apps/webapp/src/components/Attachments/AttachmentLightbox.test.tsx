import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {apiClient} from '@/apiClient';
import {fireEvent, render, screen, waitFor} from '@/test/testing-library';
import {AttachmentLightbox, type ViewedAttachment} from './AttachmentLightbox';

const attachment: ViewedAttachment = {
  id: '01900000-0000-7000-8000-000000000001' as ViewedAttachment['id'],
  ownerId: 'owner' as ViewedAttachment['ownerId'],
  fileName: 'receipt.png',
  fileExtension: 'png',
  contentType: 'image/png',
  location: 'receipt',
  createdAt: new Date(0).toISOString(),
  thumbnail: 'https://example.com/thumb',
  signedUrl: 'https://example.com/download',
  previewSignedUrl: 'https://example.com/screen',
};
describe('AttachmentLightbox', () => {
  beforeEach(() => vi.clearAllMocks());
  it('opens an existing attachment without a preview directly from its stored file', () => {
    const existing = {...attachment, previewSignedUrl: undefined};
    render(<AttachmentLightbox attachment={existing} onClose={vi.fn()} onDownload={vi.fn()} />);
    expect(screen.getByAltText(existing.fileName)).toHaveAttribute('src', existing.signedUrl);
    expect(apiClient.backend.attachment.getById).not.toHaveBeenCalled();
  });
  it('keeps the thumbnail until the preview loads and downloads the stored file', () => {
    const download = vi.fn();
    render(<AttachmentLightbox attachment={attachment} onClose={vi.fn()} onDownload={download} />);
    expect(screen.getByAltText('')).toHaveAttribute('src', attachment.thumbnail);
    const image = screen.getByAltText(attachment.fileName);
    expect(image).toHaveAttribute('src', attachment.previewSignedUrl);
    fireEvent.load(image);
    expect(screen.queryByAltText('')).toBeNull();
    expect(apiClient.backend.attachment.getById).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', {name: /download/i}));
    expect(download).toHaveBeenCalledWith(attachment);
  });
  it('refreshes once and falls back to the authorized stored file', async () => {
    const data = {...attachment, previewSignedUrl: 'https://example.com/new'};
    vi.mocked(apiClient.backend.attachment.getById).mockResolvedValueOnce([
      {data, status: 200, message: 'ok', from: 'db'},
      null,
    ]);
    render(<AttachmentLightbox attachment={attachment} onClose={vi.fn()} onDownload={vi.fn()} />);
    const image = () => screen.getByAltText(attachment.fileName);
    fireEvent.error(image());
    await waitFor(() => expect(image()).toHaveAttribute('src', data.previewSignedUrl));
    fireEvent.error(image());
    expect(image()).toHaveAttribute('src', data.signedUrl);
    fireEvent.error(image());
    expect(screen.getByRole('button', {name: /try again/i})).toBeInTheDocument();
    expect(apiClient.backend.attachment.getById).toHaveBeenCalledTimes(1);
  });
});
