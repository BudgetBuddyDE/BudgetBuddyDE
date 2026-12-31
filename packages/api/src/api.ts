import {createNoopLogger, type Logger} from '@budgetbuddyde/logger';
import {ApplicationDataService} from './services/applicationData.service';
import {AttachmentService} from './services/attachment.service';
import {AuthDataExportService} from './services/authDataExport.service';
import {BudgetService} from './services/budget.service';
import {CategoryService} from './services/category.service';
import {InsightsService} from './services/insights.service';
import {McpService} from './services/mcp.service';
import {PaymentMethodService} from './services/paymentMethod.service';
import {PreferenceService} from './services/preference.service';
import {RecurringPaymentService} from './services/recurringPayment.service';
import {ReportsService} from './services/reports.service';
import {TransactionService} from './services/transaction.service';

export class Api {
  protected backendHost: string;
  public auth: {
    dataExport: AuthDataExportService;
    mcp: McpService;
  };
  public backend: {
    application: ApplicationDataService;
    attachment: AttachmentService;
    category: CategoryService;
    paymentMethod: PaymentMethodService;
    reports: ReportsService;
    preference: PreferenceService;
    transaction: TransactionService;
    recurringPayment: RecurringPaymentService;
    budget: BudgetService;
    insights: InsightsService;
  };

  constructor(backendHost: string, logger: Logger = createNoopLogger()) {
    this.backendHost = backendHost;
    this.auth = {
      mcp: new McpService(backendHost, '/api/mcp', logger.child({module: 'McpService'})),
      dataExport: new AuthDataExportService(backendHost, '/api/auth', logger.child({module: 'AuthDataExportService'})),
    };
    this.backend = {
      application: new ApplicationDataService(
        backendHost,
        '/api/application',
        logger.child({module: 'ApplicationDataService'}),
      ),
      attachment: new AttachmentService(backendHost, '/api/attachment', logger.child({module: 'AttachmentService'})),
      category: new CategoryService(backendHost, '/api/category', logger.child({module: 'CategoryService'})),
      paymentMethod: new PaymentMethodService(
        backendHost,
        '/api/paymentMethod',
        logger.child({module: 'PaymentMethodService'}),
      ),
      reports: new ReportsService(backendHost, '/api/reports', logger.child({module: 'ReportsService'})),
      preference: new PreferenceService(backendHost, logger.child({module: 'PreferenceService'})),
      transaction: new TransactionService(
        backendHost,
        '/api/transaction',
        logger.child({module: 'TransactionService'}),
      ),
      recurringPayment: new RecurringPaymentService(
        backendHost,
        '/api/recurringPayment',
        logger.child({module: 'RecurringPaymentService'}),
      ),
      budget: new BudgetService(backendHost, '/api/budget', logger.child({module: 'BudgetService'})),
      insights: new InsightsService(backendHost, logger.child({module: 'InsightsService'})),
    };
  }
}
