import {createHmac} from 'node:crypto';
import {describe, expect, it} from 'vite-plus/test';
import {buildReportEmailContent} from '../lib/reports/email';
import {createUnsubscribeToken, verifyUnsubscribeToken} from '../lib/reports/tokens';

describe('report unsubscribe tokens', () => {
  it('round-trips the owner ID and rejects tampered or malformed tokens', () => {
    const token = createUnsubscribeToken('user-a', 'secret', new Date('2026-12-25T00:00:00.000Z'));
    expect(verifyUnsubscribeToken(token, 'secret')).toBe('user-a');
    expect(verifyUnsubscribeToken(token, 'other-secret')).toBeNull();
    expect(verifyUnsubscribeToken(undefined, 'secret')).toBeNull();
    expect(verifyUnsubscribeToken(token, undefined)).toBeNull();
    expect(verifyUnsubscribeToken('not-a-token', 'secret')).toBeNull();
    expect(verifyUnsubscribeToken('one.two.three', 'secret')).toBeNull();
    expect(verifyUnsubscribeToken(',,,.', 'secret')).toBeNull();
  });

  it('rejects validly signed payloads with the wrong shape', () => {
    const sign = (payload: object) => {
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
      return `${encoded}.${createHmac('sha256', 'secret').update(encoded).digest('base64url')}`;
    };
    expect(
      verifyUnsubscribeToken(
        sign({userId: '', purpose: 'report-unsubscribe', issuedAt: '2026-01-01T00:00:00.000Z'}),
        'secret',
      ),
    ).toBeNull();
    expect(
      verifyUnsubscribeToken(sign({userId: 'u', purpose: 'other', issuedAt: '2026-01-01T00:00:00.000Z'}), 'secret'),
    ).toBeNull();
    expect(
      verifyUnsubscribeToken(sign({userId: 'u', purpose: 'report-unsubscribe', issuedAt: 'bad'}), 'secret'),
    ).toBeNull();
    expect(
      verifyUnsubscribeToken(
        sign({userId: 'u', purpose: 'report-unsubscribe', issuedAt: '2026-01-01T00:00:00.000Z'}),
        'secret',
      ),
    ).toBe('u');
    expect(verifyUnsubscribeToken(`${Buffer.from('null').toString('base64url')}.x`, 'secret')).toBeNull();
  });
});

describe('report email content', () => {
  const dataset = {
    periodKey: '2026-11',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    language: 'en_US',
  };

  it('builds localized English content without financial values', () => {
    const content = buildReportEmailContent(
      dataset,
      'https://app.example/settings/reports',
      'https://api.example/api/report/unsubscribe?token=a&b=1',
    );
    expect(content.subject).toBe('Your BudgetBuddy report for November 2026');
    expect(content.filename).toBe('budgetbuddy-report-2026-11-01_2026-11-30.xlsx');
    expect(content.text).toContain('11/01/2026 - 11/30/2026');
    expect(content.text).toContain('https://app.example/settings/reports');
    expect(content.html).toContain('https://app.example/settings/reports');
    expect(content.html + content.text).not.toContain('token=');
    expect(content.unsubscribeUrl).toContain('token=a&b=1');
    expect(`${content.subject} ${content.html} ${content.text}`).not.toMatch(/€|EUR|12[.,]50|1000/);
  });

  it('builds localized German content', () => {
    const content = buildReportEmailContent(
      {...dataset, language: 'de_DE'},
      'https://app.example/settings/reports',
      'https://api.example/unsubscribe',
    );
    expect(content.subject).toBe('Dein BudgetBuddy-Bericht für November 2026');
    expect(content.text).toContain('01.11.2026 - 30.11.2026');
    expect(content.text).toContain('Hallo,');
    expect(content.text).toContain('Einstellungen');
  });
});
