import {expect, it, vi} from 'vite-plus/test';
import ConsentPage from '@/app/(auth)/oauth/consent/page';
import {authClient} from '@/authClient';
import {McpConnections} from '@/components/User/Mcp';
import {fireEvent, render, screen, waitFor} from '@/test/testing-library';

const client = {
  id: 'grant',
  clientId: 'example',
  name: 'Example Client',
  email: 'user@example.org',
  callback: 'https://example.org/cb',
  scopes: ['mcp:attachments', 'offline_access'],
  createdAt: '2026-01-01',
};
it('only shows actions for a verified consent request', async () => {
  vi.mocked(authClient.$fetch).mockRejectedValueOnce(new Error());
  render(<ConsentPage />);
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', {name: 'Allow'})).toBeNull();
});
it.each([true, false])('sends the user decision %s for the signed request', async accept => {
  vi.mocked(authClient.$fetch).mockResolvedValueOnce({data: client, error: null});
  vi.mocked(authClient.oauth2.consent).mockRejectedValueOnce(new Error());
  render(<ConsentPage />);
  await screen.findByText('Example Client');
  expect(screen.getByText('Read attachments and download links')).toBeInTheDocument();
  expect(screen.getByText('mcp:attachments')).toBeInTheDocument();
  expect(screen.getByText('offline_access')).toBeInTheDocument();
  expect(screen.getByText(/user@example.org/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: accept ? 'Allow' : 'Deny'}));
  expect(authClient.oauth2.consent).toHaveBeenCalledWith({accept});
  await screen.findByRole('alert');
});
it('keeps the connection on failure and removes it after successful revocation', async () => {
  const fetch = vi.mocked(authClient.$fetch);
  fetch
    .mockResolvedValueOnce({data: [client], error: null})
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({data: {revoked: true}, error: null});
  render(<McpConnections />);
  fireEvent.click(await screen.findByText('MCP connections'));
  expect(await screen.findByText('Example Client')).toBeInTheDocument();
  expect(screen.getByText('mcp:attachments')).toBeInTheDocument();
  expect(screen.getByText('offline_access')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', {name: 'Revoke'}));
  await screen.findByText('Request failed. Please try again.');
  fireEvent.click(screen.getByRole('button', {name: 'Revoke'}));
  await waitFor(() => expect(screen.queryByText('Example Client')).toBeNull());
  expect(fetch).toHaveBeenLastCalledWith('/mcp/revoke', {method: 'POST', body: {id: 'grant'}});
});
