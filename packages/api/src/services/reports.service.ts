import {BackendService} from './backend.service';
import {ReportArchiveResponse, ReportDownloadResponse, ReportJobResponse, type TReportRequest} from '../reports';

const read: RequestInit = {method: 'GET', credentials: 'include', cache: 'no-store'};
export class ReportsService extends BackendService {
  list(before?: string) {
    return this.requestJson(
      this.getBaseRequestPath() + (before ? '?before=' + encodeURIComponent(before) : ''),
      read,
      ReportArchiveResponse,
    );
  }
  create(payload: TReportRequest) {
    return this.requestJson(
      this.getBaseRequestPath(),
      {
        ...read,
        method: 'POST',
        headers: new Headers({'Content-Type': 'application/json'}),
        body: JSON.stringify(payload),
      },
      ReportJobResponse,
    );
  }
  job(id: string) {
    return this.requestJson(this.getBaseRequestPath() + '/jobs/' + encodeURIComponent(id), read, ReportJobResponse);
  }
  download(id: string) {
    return this.requestJson(
      this.getBaseRequestPath() + '/' + encodeURIComponent(id) + '/download',
      read,
      ReportDownloadResponse,
    );
  }
}
