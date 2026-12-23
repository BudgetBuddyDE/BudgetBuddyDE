export type AccountListInput = {
  id: string;
  providerId: string;
  createdAt: Date | string;
};

export type AccountListItem = {
  id: string;
  providerId: string;
  createdAtLabel: string;
};

export function createAccountListItems(
  accounts: readonly AccountListInput[],
  formatDate: (date: Date) => string,
): AccountListItem[] {
  return accounts.map(account => ({
    id: account.id,
    providerId: account.providerId,
    createdAtLabel: formatDate(new Date(account.createdAt)),
  }));
}
