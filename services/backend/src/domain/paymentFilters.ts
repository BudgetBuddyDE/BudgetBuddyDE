import {Category} from '@budgetbuddyde/api/category';
import {PaymentMethod} from '@budgetbuddyde/api/paymentMethod';
import z from 'zod';

export const categoryAndPaymentMethodFilters = {
  $categories: z
    .array(Category.shape.id)
    .or(Category.shape.id)
    .transform(value => (Array.isArray(value) ? value : [value]))
    .optional(),
  $excl_categories: z
    .array(Category.shape.id)
    .or(Category.shape.id)
    .transform(value => (Array.isArray(value) ? value : [value]))
    .optional(),
  $paymentMethods: z
    .array(PaymentMethod.shape.id)
    .or(PaymentMethod.shape.id)
    .transform(value => (Array.isArray(value) ? value : [value]))
    .optional(),
  $excl_paymentMethods: z
    .array(PaymentMethod.shape.id)
    .or(PaymentMethod.shape.id)
    .transform(value => (Array.isArray(value) ? value : [value]))
    .optional(),
};

export function paymentFilters(query: z.output<z.ZodObject<typeof categoryAndPaymentMethodFilters>>) {
  const additionalFilters: {columnName: 'categoryId' | 'paymentMethodId'; operator: 'in' | 'notIn'; value: string[]}[] =
    [];
  if (query.$categories) {
    additionalFilters.push({columnName: 'categoryId', operator: 'in', value: query.$categories});
  }
  if (query.$excl_categories) {
    additionalFilters.push({columnName: 'categoryId', operator: 'notIn', value: query.$excl_categories});
  }
  if (query.$paymentMethods) {
    additionalFilters.push({columnName: 'paymentMethodId', operator: 'in', value: query.$paymentMethods});
  }
  if (query.$excl_paymentMethods) {
    additionalFilters.push({columnName: 'paymentMethodId', operator: 'notIn', value: query.$excl_paymentMethods});
  }
  return additionalFilters;
}
