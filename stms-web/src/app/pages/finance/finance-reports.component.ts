import { Component, Input, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { FinAccount, FinanceReportKind, SupplierRow } from '../../core/finance.models';
import { ReportDoc } from '../../core/models';
import { PdfService } from '../../core/pdf.service';
import { errMsg, firstOfMonth, isoDate } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { ReportViewComponent } from '../../shared/report-view.component';

@Component({
  selector: 'app-finance-reports',
  standalone: true,
  imports: [FormsModule, TPipe, ReportViewComponent],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    <div class="toolbar">
      <label>{{ 'Report' | t }}
        <select [ngModel]="kind()" (ngModelChange)="pick($event)">
          @for (k of kinds; track k.id) { <option [value]="k.id">{{ k.name | t }}</option> }
        </select>
      </label>
      @if (usesRange()) {
        <label>{{ 'From' | t }} <input type="date" [ngModel]="from" (ngModelChange)="from = $event"></label>
      }
      <label>{{ (usesRange() ? 'To' : 'As at') | t }} <input type="date" [ngModel]="to" (ngModelChange)="to = $event"></label>
      @if (kind() === 'ledger') {
        <label>{{ 'Account' | t }}
          <select [ngModel]="account" (ngModelChange)="account = $event">
            <option value="">--</option>
            @for (a of accounts(); track a.id) { <option [value]="a.code">{{ a.code }} {{ a.name }}</option> }
          </select>
        </label>
      }
      @if (kind() === 'supplier-statement') {
        <label>{{ 'Supplier' | t }}
          <select [ngModel]="supplierId" (ngModelChange)="supplierId = $event">
            <option value="">--</option>
            @for (s of suppliers(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
          </select>
        </label>
      }
      <button type="button" class="btn small primary" (click)="run()">{{ 'Show' | t }}</button>
      @if (doc()) {
        <button type="button" class="btn small" (click)="download()">{{ 'Download PDF' | t }}</button>
        <button type="button" class="btn small" (click)="print()">{{ 'Print' | t }}</button>
      }
    </div>
    @if (loading()) { <p class="muted">{{ 'Loading...' | t }}</p> }
    <app-report-view [doc]="doc()"></app-report-view>
  `
})
export class FinanceReportsComponent implements OnInit {
  @Input() startDate = '';
  private api = inject(ApiService);
  private pdf = inject(PdfService);
  readonly kind = signal<FinanceReportKind>('income-statement');
  readonly doc = signal<ReportDoc | null>(null);
  readonly accounts = signal<FinAccount[]>([]);
  readonly suppliers = signal<SupplierRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly kinds: { id: FinanceReportKind; name: string }[] = [
    { id: 'income-statement', name: 'Income statement' }, { id: 'balance-sheet', name: 'Balance sheet' },
    { id: 'cash-flow', name: 'Cash flow' }, { id: 'trial-balance', name: 'Trial balance' }, { id: 'ledger', name: 'Account ledger' },
    { id: 'stock-valuation', name: 'Stock valuation' }, { id: 'payables', name: 'Supplier balances' },
    { id: 'supplier-statement', name: 'Supplier statement' }, { id: 'vat', name: 'VAT summary' },
    { id: 'sales-register', name: 'Sales register' }, { id: 'purchase-register', name: 'Purchase register' },
    { id: 'reconciliation', name: 'Reconciliation checks' }
  ];
  from = firstOfMonth();
  to = isoDate(new Date());
  account = '';
  supplierId = '';

  ngOnInit(): void {
    this.api.financeAccounts().subscribe({ next: a => this.accounts.set(a), error: () => {} });
    this.api.suppliers().subscribe({ next: s => this.suppliers.set(s), error: () => {} });
    this.run();
  }

  usesRange(): boolean { return !['balance-sheet', 'trial-balance', 'payables', 'supplier-statement'].includes(this.kind()); }
  pick(k: FinanceReportKind): void { this.kind.set(k); this.doc.set(null); }
  private query() { return { from: this.from, to: this.to, account: this.account || undefined, supplierId: this.supplierId || undefined }; }

  run(): void {
    this.error.set(''); this.loading.set(true);
    this.api.financeReport(this.kind(), this.query()).subscribe({
      next: d => { this.doc.set(d); this.loading.set(false); },
      error: e => { this.error.set(errMsg(e)); this.loading.set(false); }
    });
  }
  download(): void {
    this.pdf.download(this.api.financeReportPdf(this.kind(), this.query()), `${this.kind()}-${this.to}.pdf`, e => this.error.set(errMsg(e)));
  }
  print(): void { this.pdf.print(this.api.financeReportPdf(this.kind(), this.query()), e => this.error.set(errMsg(e))); }
}