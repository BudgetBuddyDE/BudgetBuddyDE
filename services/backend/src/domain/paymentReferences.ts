import {db} from '../db';
import {hasAllOwnedIds, ownedIdsFinder} from '../router/batch';

type PaymentReferences = {categoryId?: string | null; paymentMethodId?: string | null};

export async function ownsPaymentReferences(userId: string, inputs: readonly PaymentReferences[]) {
  const [categories, methods] = await Promise.all([
    hasAllOwnedIds(
      userId,
      inputs.flatMap(item => (item.categoryId ? [item.categoryId] : [])),
      ownedIdsFinder(db.query.categories),
    ),
    hasAllOwnedIds(
      userId,
      inputs.flatMap(item => (item.paymentMethodId ? [item.paymentMethodId] : [])),
      ownedIdsFinder(db.query.paymentMethods),
    ),
  ]);
  return categories && methods;
}
