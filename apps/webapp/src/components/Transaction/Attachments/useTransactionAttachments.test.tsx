import type {TTransaction} from '@budgetbuddyde/api/transaction';
import {act, renderHook, waitFor} from '@testing-library/react';
import {expect, it, vi} from 'vite-plus/test';
import {apiClient} from '@/test/mocks/apiClient';
import {useTransactionAttachments} from './useTransactionAttachments';
const showSnackbar = vi.hoisted(() => vi.fn());
vi.mock('@/components/Snackbar', () => ({useSnackbarContext: () => ({showSnackbar})}));
const tx = apiClient.backend.transaction;
const id = '01900000-0000-7000-8000-000000000001' as TTransaction['id'];
async function setup() {
  showSnackbar.mockClear();
  tx.getTransactionAttachments.mockResolvedValue([{data: [{id}], totalCount: 1}, null]);
  const {result} = renderHook(() => useTransactionAttachments(id));
  await waitFor(() => expect(result.current.state.isLoading).toBe(false));
  return result;
}
it('rejects mixed files and accepts octet-stream HEIC and HEIF', async () => {
  const result = await setup();
  const images = ['photo.HEIC', 'photo.heif'].map(name => new File(['test'], name, {type: 'application/octet-stream'}));
  await act(() => result.current.handleUpload([...images, new File(['test'], 'bad.txt', {type: 'text/plain'})]));
  expect(tx.uploadTransactionAttachments).not.toHaveBeenCalled();
  expect(showSnackbar).toHaveBeenCalledWith({message: expect.stringContaining('bad.txt')});
  tx.uploadTransactionAttachments.mockResolvedValue([{data: [{id: 'new'}]}, null]);
  await act(() => result.current.handleUpload(images));
  expect(tx.uploadTransactionAttachments).toHaveBeenCalledWith(id, images);
  expect(result.current.state.totalCount).toBe(2);
});
it('keeps existing attachments after upload and delete failures', async () => {
  const result = await setup();
  tx.uploadTransactionAttachments.mockResolvedValue([null, new Error('offline')]);
  await act(() => result.current.handleUpload([new File(['x'], 'a.png', {type: 'image/png'})]));
  expect(showSnackbar).toHaveBeenCalledWith({message: 'Upload failed: offline'});
  act(() => result.current.dispatch({type: 'DELETE_OPEN', attachmentId: result.current.state.attachments[0].id}));
  tx.deleteTransactionAttachments.mockResolvedValue([null, new Error('offline')]);
  await act(() => result.current.handleDeleteConfirm());
  expect(showSnackbar).toHaveBeenCalledWith({message: 'Delete failed: offline'});
  expect(result.current.state).toMatchObject({isUploading: false, attachments: [{id}], totalCount: 1});
});
