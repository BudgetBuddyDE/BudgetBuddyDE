const dependencies: Record<string, readonly string[]> = {
  '/api/category': ['/api/category', '/api/transaction', '/api/recurringPayment', '/api/budget', '/api/insights'],
  '/api/paymentMethod': [
    '/api/paymentMethod',
    '/api/transaction',
    '/api/recurringPayment',
    '/api/budget',
    '/api/insights',
  ],
  '/api/transaction': ['/api/transaction', '/api/budget', '/api/insights', '/api/category'],
  '/api/recurringPayment': ['/api/recurringPayment', '/api/budget'],
  '/api/budget': ['/api/budget', '/api/insights'],
  '/api/preference': ['/api/preference'],
};

export function affectedRoutes(path: string): readonly string[] {
  return dependencies[path] ?? [path];
}
