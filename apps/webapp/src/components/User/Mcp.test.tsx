import {expect, it, vi} from 'vite-plus/test';
import ConsentPage from '@/app/(auth)/oauth/consent/page';
import {authClient} from '@/authClient';
import {McpConnections} from '@/components/User/Mcp';
import {fireEvent, render, screen, waitFor, within} from '@/test/testing-library';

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
it('keeps the card title as level-two heading and subtitle as paragraph', () => {
  vi.mocked(authClient.$fetch).mockResolvedValueOnce({data: [], error: null});
  render(<McpConnections />);

  const heading = screen.getByRole('heading', {level: 2, name: /MCP connections/});
  expect(heading.tagName).toBe('H2');
  const subtitle = screen.getByText('Manage apps and assistants connected through MCP.');
  expect(subtitle.tagName).toBe('P');
  expect(screen.queryByRole('heading', {name: 'Manage apps and assistants connected through MCP.'})).toBeNull();
});

it('keeps the connection on failure and removes it after successful revocation', async () => {
  const fetch = vi.mocked(authClient.$fetch);
  fetch
    .mockResolvedValueOnce({data: [client], error: null})
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({data: {revoked: true}, error: null});
  render(<McpConnections />);
  fireEvent.click(await screen.findByRole('button', {name: /Example Client/}));
  expect(screen.getAllByText('mcp:attachments')).toHaveLength(2);
  expect(screen.getAllByText('offline_access')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', {name: 'Revoke'}));
  await screen.findByText('Request failed. Please try again.');
  fireEvent.click(screen.getByRole('button', {name: 'Revoke'}));
  await waitFor(() => expect(screen.queryByText('Example Client')).toBeNull());
  expect(fetch).toHaveBeenLastCalledWith('/mcp/revoke', {method: 'POST', body: {id: 'grant'}});
});

it('renders one accordion per connection with scopes first and summary chips', async () => {
  const second = {...client, id: 'grant-2', clientId: 'second', name: 'Second Client', scopes: ['mcp:read']};
  vi.mocked(authClient.$fetch).mockResolvedValueOnce({data: [client, second], error: null});
  render(<McpConnections />);

  const firstSummary = await screen.findByRole('button', {name: /Example Client/});
  const secondSummary = screen.getByRole('button', {name: /Second Client/});
  expect(firstSummary).toHaveAttribute('aria-expanded', 'false');
  expect(secondSummary).toHaveAttribute('aria-expanded', 'false');

  const firstControls = firstSummary.getAttribute('aria-controls');
  const secondControls = secondSummary.getAttribute('aria-controls');
  expect(firstControls).toBeTruthy();
  expect(secondControls).toBeTruthy();
  expect(firstControls).not.toBe(secondControls);
  expect(document.querySelectorAll(`[id="${firstControls}"]`)).toHaveLength(1);
  expect(document.querySelectorAll(`[id="${secondControls}"]`)).toHaveLength(1);

  fireEvent.click(firstSummary);
  expect(firstSummary).toHaveAttribute('aria-expanded', 'true');
  expect(secondSummary).toHaveAttribute('aria-expanded', 'false');

  const firstAccordion = firstSummary.closest('.MuiAccordion-root') as HTMLElement;
  const code = within(firstAccordion).getAllByText('mcp:attachments')[0]!;
  const description = within(firstAccordion).getByText('Read attachments and download links');
  expect(code.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const chipList = within(firstAccordion).getByRole('list', {name: 'Permissions'});
  expect(within(chipList).getByText('mcp:attachments')).toBeInTheDocument();
  expect(within(chipList).getByText('offline_access')).toBeInTheDocument();
});
