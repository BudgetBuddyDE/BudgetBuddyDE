import {describe, it, expect} from 'vite-plus/test';
import {ReportRequest, ReportArchive} from './reports';
describe('reports', () => {
  it('requires a valid month, request UUID and explicit mail choice', () => {
    const body = {periodKey: '2025-12', sendEmail: false, requestId: '00000000-0000-4000-8000-000000000001'};
    expect(ReportRequest.safeParse(body).success).toBe(true);
    for (const change of [
      {ownerId: 'x'},
      {sendEmail: 'false'},
      {periodKey: '2025-13'},
      {requestId: 'x'},
      {email: 'someone@example.org'},
    ])
      expect(ReportRequest.safeParse({...body, ...change}).success).toBe(false);
  });
  it('rejects partial published versions', () => {
    expect(ReportArchive.safeParse({versions: [{id: 'one'}], jobs: [], next: null}).success).toBe(false);
  });
});
