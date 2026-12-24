import type {IReportDataset} from './types';
import {formatReportMonth} from './period';

export const REPORT_WORKBOOK_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface IReportEmailContent {
  subject: string;
  html: string;
  text: string;
  filename: string;
  unsubscribeUrl: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatDateOnly(value: string, language: string): string {
  const locale = language === 'de_DE' ? 'de-DE' : 'en-US';
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00.000Z`));
}

/** Builds localized report email text without any financial values. */
export function buildReportEmailContent(
  dataset: Pick<IReportDataset, 'periodKey' | 'periodStart' | 'periodEnd' | 'language'>,
  settingsUrl: string,
  unsubscribeUrl: string,
): IReportEmailContent {
  const german = dataset.language === 'de_DE';
  const month = formatReportMonth(dataset.periodKey, dataset.language);
  const period = `${formatDateOnly(dataset.periodStart, dataset.language)} - ${formatDateOnly(dataset.periodEnd, dataset.language)}`;
  const subject = german
    ? `Dein BudgetBuddy-Bericht für ${month}`
    : `Your BudgetBuddy report for ${month}`;
  const greeting = german ? 'Hallo,' : 'Hello,';
  const body = german
    ? `dein monatlicher BudgetBuddy-Bericht für den Zeitraum ${period} ist als Excel-Arbeitsmappe angehängt.`
    : `your monthly BudgetBuddy report for the period ${period} is attached as an Excel workbook.`;
  const settingsText = german
    ? 'Du kannst Berichte in den Einstellungen verwalten oder deaktivieren.'
    : 'You can manage or disable reports in your settings.';
  const privacyText = german
    ? 'Die E-Mail enthält keine Finanzdaten im Text. Alle Beträge stehen ausschließlich in der angehängten Arbeitsmappe.'
    : 'This email does not contain financial data in its body. All amounts are only in the attached workbook.';
  const unsubscribeText = german ? 'Berichte mit einem Klick abbestellen' : 'Unsubscribe from reports with one click';
  const html = [
    `<p>${greeting}</p>`,
    `<p>${escapeHtml(body)}</p>`,
    `<p>${escapeHtml(privacyText)}</p>`,
    `<p><a href="${escapeHtml(settingsUrl)}">BudgetBuddy</a></p>`,
    `<p><a href="${escapeHtml(unsubscribeUrl)}">${escapeHtml(unsubscribeText)}</a></p>`,
  ].join('');
  const text = [greeting, body, privacyText, `${settingsText} ${settingsUrl}`, `${unsubscribeText}: ${unsubscribeUrl}`].join(
    '\n\n',
  );
  return {
    subject,
    html,
    text,
    filename: `budgetbuddy-report-${dataset.periodStart}_${dataset.periodEnd}.xlsx`,
    unsubscribeUrl,
  };
}
