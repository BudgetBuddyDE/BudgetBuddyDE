import {transactions} from '@budgetbuddyde/db/backend';
import {db} from '../db';

type BookingSource = {
  ownerId: string;
  categoryId: string;
  paymentMethodId: string;
  receiver: string;
  information: string | null;
  transferAmount: number;
};

export function bookingValues(payment: BookingSource, processedAt: Date) {
  return {
    ownerId: payment.ownerId,
    categoryId: payment.categoryId,
    paymentMethodId: payment.paymentMethodId,
    processedAt,
    receiver: payment.receiver,
    transferAmount: payment.transferAmount,
    information: payment.information,
  };
}

/**
 * Creates a transaction from a single recurring payment record.
 * @param payment - The recurring payment to execute
 * @param processedAt - The date to use as processedAt (defaults to now)
 * @returns The created transaction record
 */
export async function createTransactionFromRecurringPayment(payment: BookingSource, processedAt: Date = new Date()) {
  const [createdTransaction] = await db.insert(transactions).values(bookingValues(payment, processedAt)).returning();

  return createdTransaction;
}
