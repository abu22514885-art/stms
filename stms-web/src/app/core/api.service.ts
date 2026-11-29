import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_URL } from './config';
import { AuditRow, ExpenseRow, FinAccount, FinanceReportKind, FinanceReportQuery, FinanceStatus, FinanceSummary, JournalEntryView, PurchaseRow, ReturnRow, SaleLookup, SupplierPaymentRow, SupplierRow, TaxSettings } from './finance.models';
import { EmployeeDetail, EmployeeFilter, EmployeeList, EmployeeSaleRow } from './employee.models';
import {
  AdminDashboard, Paged, CompanyInfo, CompanySettings, CreateSaleRequest, CreateSaleResponse, LoanReminder, LoanRow, LoanStatement,
  PasswordResetRequestItem, PaymentMethod, PaymentRequest, Period, Product, ProductCreateInput, ProductInput, ReportDoc, Sale, SalespersonDashboard,
  SaleSummary, SessionSummary, StockNotification, User
} from './models';

function params(obj: Record<string, string | number | boolean | null | undefined>): HttpParams {
  let p = new HttpParams();
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v !== null && v !== undefined && v !== '') p = p.set(k, String(v));
  }
  return p;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private url(path: string): string { return `${API_URL}${path}`; }

  // ---- accounts
  register(fullName: string, username: string, password: string): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(this.url('/api/auth/register'), { fullName, username, password });
  }
  users(status: string | undefined, page: number, pageSize: number): Observable<Paged<User>> {
    return this.http.get<Paged<User>>(this.url('/api/users'), { params: params({ status, page, pageSize }) });
  }
  approveUser(id: string): Observable<unknown> { return this.http.post(this.url(`/api/users/${id}/approve`), {}); }
  rejectUser(id: string): Observable<unknown> { return this.http.post(this.url(`/api/users/${id}/reject`), {}); }
  toggleUser(id: string): Observable<unknown> { return this.http.post(this.url(`/api/users/${id}/toggle-active`), {}); }
  vapidPublicKey(): Observable<{ publicKey: string }> {
    return this.http.get<{ publicKey: string }>(this.url('/api/push/vapid-public-key'));
  }
  savePushSubscription(subscription: { endpoint: string; p256dh: string; auth: string }): Observable<void> {
    return this.http.post<void>(this.url('/api/push/subscriptions'), subscription);
  }
  removePushSubscription(subscription: { endpoint: string; p256dh: string; auth: string }): Observable<void> {
    return this.http.delete<void>(this.url('/api/push/subscriptions'), { body: subscription });
  }
  passwordResetRequests(): Observable<PasswordResetRequestItem[]> {
    return this.http.get<PasswordResetRequestItem[]>(this.url('/api/users/password-reset-requests'));
  }
  approvePasswordReset(id: string): Observable<unknown> {
    return this.http.post(this.url(`/api/users/password-reset-requests/${id}/approve`), {});
  }
  rejectPasswordReset(id: string): Observable<unknown> {
    return this.http.post(this.url(`/api/users/password-reset-requests/${id}/reject`), {});
  }

  // ---- products and stock
  products(q: { search?: string; status?: string; inStock?: boolean; page: number; pageSize: number }): Observable<Paged<Product>> {
    return this.http.get<Paged<Product>>(this.url('/api/products'), { params: params(q) });
  }
  createProduct(p: ProductCreateInput): Observable<Product> { return this.http.post<Product>(this.url('/api/products'), p); }
  updateProduct(id: string, p: ProductInput): Observable<Product> { return this.http.put<Product>(this.url(`/api/products/${id}`), p); }
  deleteProduct(id: string): Observable<unknown> { return this.http.delete(this.url(`/api/products/${id}`)); }
  restock(id: string, quantity: number): Observable<Product> {
    return this.http.post<Product>(this.url(`/api/products/${id}/restock`), { quantity });
  }
  adjustStock(id: string, quantity: number, reason: string): Observable<Product> {
    return this.http.post<Product>(this.url(`/api/products/${id}/adjust`), { quantity, reason });
  }
  lowStock(): Observable<StockNotification> { return this.http.get<StockNotification>(this.url('/api/notifications/low-stock')); }

  // ---- payment configuration
  paymentMethods(): Observable<PaymentMethod[]> { return this.http.get<PaymentMethod[]>(this.url('/api/payment-methods')); }
  addProvider(paymentMethodId: number, name: string): Observable<unknown> {
    return this.http.post(this.url('/api/payment-methods/providers'), { paymentMethodId, name, isActive: true });
  }
  updateProvider(id: number, paymentMethodId: number, name: string, isActive: boolean): Observable<unknown> {
    return this.http.put(this.url(`/api/payment-methods/providers/${id}`), { paymentMethodId, name, isActive });
  }
  deleteProvider(id: number): Observable<unknown> { return this.http.delete(this.url(`/api/payment-methods/providers/${id}`)); }

  // ---- sales
  createSale(req: CreateSaleRequest): Observable<CreateSaleResponse> {
    return this.http.post<CreateSaleResponse>(this.url('/api/sales'), req);
  }
  sales(filter: { from?: string; to?: string; status?: string; salespersonId?: string; isLoan?: boolean; page: number; pageSize: number }): Observable<Paged<SaleSummary>> {
    return this.http.get<Paged<SaleSummary>>(this.url('/api/sales'), { params: params(filter) });
  }
  employees(f: EmployeeFilter): Observable<EmployeeList> {
    return this.http.get<EmployeeList>(this.url('/api/employees'), { params: params({ ...f }) });
  }
  employee(id: string, f: EmployeeFilter): Observable<EmployeeDetail> {
    return this.http.get<EmployeeDetail>(this.url(`/api/employees/${id}`), { params: params({ ...f }) });
  }
  employeeSales(id: string, f: EmployeeFilter, page: number, pageSize: number): Observable<Paged<EmployeeSaleRow>> {
    return this.http.get<Paged<EmployeeSaleRow>>(this.url(`/api/employees/${id}/sales`), { params: params({ ...f, page, pageSize }) });
  }
  createEmployee(body: { fullName: string; username: string; password: string }): Observable<unknown> {
    return this.http.post(this.url('/api/employees'), body);
  }
  updateEmployee(id: string, body: { fullName: string; username: string }): Observable<unknown> {
    return this.http.put(this.url(`/api/employees/${id}`), body);
  }
  resetEmployeePassword(id: string, newPassword: string): Observable<unknown> {
    return this.http.post(this.url(`/api/employees/${id}/reset-password`), { newPassword });
  }
  // ---- finance
  financeStatus(): Observable<FinanceStatus> { return this.http.get<FinanceStatus>(this.url('/api/finance/status')); }
  financeSetupSuggestion(date: string): Observable<{ date: string; inventory: number; receivable: number }> {
    return this.http.get<{ date: string; inventory: number; receivable: number }>(this.url('/api/finance/setup'), { params: params({ date }) });
  }
  financeSetup(body: { startDate: string; cash: number; bank: number; receivable: number; inventory: number; payable: number }): Observable<unknown> {
    return this.http.post(this.url('/api/finance/setup'), body);
  }
  financeSummary(q: { from?: string; to?: string }): Observable<FinanceSummary> {
    return this.http.get<FinanceSummary>(this.url('/api/finance/summary'), { params: params({ ...q }) });
  }
  financeAccounts(type?: string): Observable<FinAccount[]> {
    return this.http.get<FinAccount[]>(this.url('/api/finance/accounts'), { params: params({ type }) });
  }
  addExpenseAccount(code: string, name: string): Observable<unknown> { return this.http.post(this.url('/api/finance/accounts'), { code, name }); }
  financeReport(kind: FinanceReportKind, q: FinanceReportQuery): Observable<ReportDoc> {
    return this.http.get<ReportDoc>(this.url(`/api/finance/reports/${kind}`), { params: params({ ...q }) });
  }
  financeReportPdf(kind: FinanceReportKind, q: FinanceReportQuery): Observable<Blob> {
    return this.http.get(this.url(`/api/finance/reports/${kind}`), { params: params({ ...q, format: 'pdf' }), responseType: 'blob' });
  }
  journal(q: { from?: string; to?: string; source?: string; q?: string; page: number; pageSize: number }): Observable<Paged<JournalEntryView>> {
    return this.http.get<Paged<JournalEntryView>>(this.url('/api/finance/journal'), { params: params({ ...q }) });
  }
  manualEntry(body: { date: string; memo: string; lines: { accountCode: string; debit: number; credit: number; memo?: string }[] }): Observable<unknown> {
    return this.http.post(this.url('/api/finance/journal'), body);
  }
  reverseEntry(id: string, reason: string): Observable<unknown> { return this.http.post(this.url(`/api/finance/journal/${id}/reverse`), { reason }); }
  expenses(q: { from?: string; to?: string; page: number; pageSize: number }): Observable<Paged<ExpenseRow>> {
    return this.http.get<Paged<ExpenseRow>>(this.url('/api/finance/expenses'), { params: params({ ...q }) });
  }
  addExpense(body: { date: string; accountCode: string; amount: number; vatAmount: number; payee: string; description: string; method: string; reference: string }): Observable<unknown> {
    return this.http.post(this.url('/api/finance/expenses'), body);
  }
  voidExpense(id: string, reason: string): Observable<unknown> { return this.http.post(this.url(`/api/finance/expenses/${id}/void`), { reason }); }
  suppliers(): Observable<SupplierRow[]> { return this.http.get<SupplierRow[]>(this.url('/api/finance/suppliers')); }
  addSupplier(b: { name: string; phone: string; tin: string; address: string }): Observable<unknown> { return this.http.post(this.url('/api/finance/suppliers'), b); }
  updateSupplier(id: string, b: { name: string; phone: string; tin: string; address: string }): Observable<unknown> { return this.http.put(this.url(`/api/finance/suppliers/${id}`), b); }
  purchases(q: { supplierId?: string; from?: string; to?: string; page: number; pageSize: number }): Observable<Paged<PurchaseRow>> {
    return this.http.get<Paged<PurchaseRow>>(this.url('/api/finance/purchases'), { params: params({ ...q }) });
  }
  addPurchase(b: { supplierId: string; date: string; invoiceRef: string; vatAmount: number; notes: string; items: { productId: string; quantity: number; unitCost: number }[] }): Observable<unknown> {
    return this.http.post(this.url('/api/finance/purchases'), b);
  }
  voidPurchase(id: string, reason: string): Observable<unknown> { return this.http.post(this.url(`/api/finance/purchases/${id}/void`), { reason }); }
  supplierPayments(q: { supplierId?: string; page: number; pageSize: number }): Observable<Paged<SupplierPaymentRow>> {
    return this.http.get<Paged<SupplierPaymentRow>>(this.url('/api/finance/supplier-payments'), { params: params({ ...q }) });
  }
  addSupplierPayment(b: { supplierId: string; purchaseId?: string; date: string; amount: number; method: string; reference: string }): Observable<unknown> {
    return this.http.post(this.url('/api/finance/supplier-payments'), b);
  }
  voidSupplierPayment(id: string, reason: string): Observable<unknown> { return this.http.post(this.url(`/api/finance/supplier-payments/${id}/void`), { reason }); }
  returns(q: { from?: string; to?: string; page: number; pageSize: number }): Observable<Paged<ReturnRow>> {
    return this.http.get<Paged<ReturnRow>>(this.url('/api/finance/returns'), { params: params({ ...q }) });
  }
  saleLookup(invoice: string): Observable<SaleLookup> { return this.http.get<SaleLookup>(this.url('/api/finance/sale-lookup'), { params: params({ invoice }) }); }
  addReturn(b: { saleId: string; items: { saleItemId: string; quantity: number }[]; reason: string; refundMethod: string; reference: string; restock: boolean }): Observable<unknown> {
    return this.http.post(this.url('/api/finance/returns'), b);
  }
  cancelSale(id: string, reason: string): Observable<unknown> { return this.http.post(this.url(`/api/finance/sales/${id}/cancel`), { reason }); }
  taxSettings(): Observable<TaxSettings> { return this.http.get<TaxSettings>(this.url('/api/finance/tax-settings')); }
  saveTaxSettings(b: { vatRegistered: string; vatNumber: string; taxpayerName: string; filingFrequency: string; vatThreshold: number | null; fiscalYearStart: string }): Observable<unknown> {
    return this.http.put(this.url('/api/finance/tax-settings'), b);
  }
  audit(q: { from?: string; to?: string; entityType?: string; page: number; pageSize: number }): Observable<Paged<AuditRow>> {
    return this.http.get<Paged<AuditRow>>(this.url('/api/finance/audit'), { params: params({ ...q }) });
  }
  accountMe(): Observable<{ id: string; fullName: string; username: string; role: string }> {
    return this.http.get<{ id: string; fullName: string; username: string; role: string }>(this.url('/api/account/me'));
  }
  changeUsername(newUsername: string, currentPassword: string): Observable<{ username: string }> {
    return this.http.put<{ username: string }>(this.url('/api/account/username'), { newUsername, currentPassword });
  }
  changePassword(currentPassword: string, newPassword: string): Observable<unknown> {
    return this.http.post(this.url('/api/account/password'), { currentPassword, newPassword });
  }
  getPreferences(): Observable<Record<string, string | null>> {
    return this.http.get<Record<string, string | null>>(this.url('/api/account/preferences'));
  }
  savePreferences(p: { mode: string; accent: string; font: string; size: string }): Observable<unknown> {
    return this.http.put(this.url('/api/account/preferences'), p);
  }
  sale(id: string): Observable<Sale> { return this.http.get<Sale>(this.url(`/api/sales/${id}`)); }
  receiptPdf(id: string): Observable<Blob> {
    return this.http.get(this.url(`/api/sales/${id}/receipt`), { responseType: 'blob' });
  }

  // ---- loans
  loans(status: string, search: string, page: number, pageSize: number): Observable<Paged<LoanRow>> {
    return this.http.get<Paged<LoanRow>>(this.url('/api/loans'), { params: params({ status, search, page, pageSize }) });
  }
  loan(id: string): Observable<Sale> { return this.http.get<Sale>(this.url(`/api/loans/${id}`)); }
  loanStatement(id: string): Observable<LoanStatement> { return this.http.get<LoanStatement>(this.url(`/api/loans/${id}/statement`)); }
  loanReminders(): Observable<LoanReminder[]> { return this.http.get<LoanReminder[]>(this.url('/api/loans/reminders')); }
  reminderDone(id: string): Observable<void> { return this.http.post<void>(this.url(`/api/loans/reminders/${id}/done`), {}); }
  payLoan(id: string, payment: PaymentRequest): Observable<Sale> {
    return this.http.post<Sale>(this.url(`/api/loans/${id}/payments`), payment);
  }

  // ---- uploads
  uploadProof(file: File): Observable<{ path: string }> {
    const form = new FormData();
    form.append('file', file);
    return this.http.post<{ path: string }>(this.url('/api/uploads/payment-proof'), form);
  }
  proofImage(path: string): Observable<Blob> {
    // path looks like "payment-proofs/<name>.jpg"
    return this.http.get(this.url(`/api/uploads/${path}`), { responseType: 'blob' });
  }

  // ---- daily session
  sessionToday(): Observable<SessionSummary> { return this.http.get<SessionSummary>(this.url('/api/sessions/today')); }
  checkout(): Observable<SessionSummary> { return this.http.post<SessionSummary>(this.url('/api/sessions/checkout'), {}); }
  reopenSession(id: string): Observable<unknown> { return this.http.post(this.url(`/api/sessions/${id}/reopen`), {}); }

  // ---- dashboards
  salespersonDashboard(): Observable<SalespersonDashboard> {
    return this.http.get<SalespersonDashboard>(this.url('/api/dashboard/salesperson'));
  }
  adminDashboard(period: Period): Observable<AdminDashboard> {
    return this.http.get<AdminDashboard>(this.url('/api/dashboard/admin'), { params: params({ period }) });
  }

  // ---- reports (json for the screen, pdf for download)
  report(kind: 'sales' | 'stock' | 'loans' | 'performance' | 'vat-summary' | 'vat-register' | 'credit-outstanding' | 'credit-overdue' | 'credit-collections' | 'credit-penalties', q: { from?: string; to?: string; status?: string }): Observable<ReportDoc> {
    return this.http.get<ReportDoc>(this.url(`/api/reports/${kind}`), { params: params({ ...q, format: 'json' }) });
  }
  reportPdf(kind: 'sales' | 'stock' | 'loans' | 'performance' | 'vat-summary' | 'vat-register' | 'credit-outstanding' | 'credit-overdue' | 'credit-collections' | 'credit-penalties', q: { from?: string; to?: string; status?: string }): Observable<Blob> {
    return this.http.get(this.url(`/api/reports/${kind}`), { params: params({ ...q, format: 'pdf' }), responseType: 'blob' });
  }

  // ---- settings
  company(): Observable<CompanySettings> { return this.http.get<CompanySettings>(this.url('/api/settings/company')); }
  saveCompany(c: { companyName: string; address: string; phone: string; tin: string }): Observable<CompanyInfo> {
    return this.http.put<CompanyInfo>(this.url('/api/settings/company'), c);
  }
}