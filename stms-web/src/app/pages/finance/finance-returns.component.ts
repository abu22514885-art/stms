import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { ReturnRow, SaleLookup } from '../../core/finance.models';
import { errMsg } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { MoneyPipe } from '../../core/money.pipe';
import { FdatePipe } from '../../core/fdate.pipe';
import { NumInputDirective } from '../../core/num-input.directive';
import { PagerComponent } from '../../shared/pager.component';

// Returns and refunds, and cancelling a whole sale. Both are recorded in the books and the audit log.
@Component({
  selector: 'app-finance-returns',
  standalone: true,
  imports: [FormsModule, TPipe, MoneyPipe, FdatePipe, NumInputDirective, PagerComponent],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    @if (message()) { <div class="alert success">{{ message() | t }}</div> }

    <div class="card">
      <h3>{{ 'Return or cancel a sale' | t }}</h3>
      <div class="toolbar">
        <input type="search" [placeholder]="'Invoice number' | t" [ngModel]="invoice" (ngModelChange)="invoice = $event" (keyup.enter)="lookup()">
        <button type="button" class="btn small primary" (click)="lookup()">{{ 'Find' | t }}</button>
      </div>
      @if (sale(); as s) {
        <p><strong>{{ s.invoiceNo }}</strong>, {{ s.createdAt | fdate:'datetime' }}. {{ 'Total' | t }} {{ s.total | money }}, {{ 'paid' | t }} {{ s.amountPaid | money }},
          {{ 'already refunded' | t }} {{ s.refunded | money }}.
          @if (s.isLoan) { <span class="badge warn">{{ 'Loan' | t }}</span> }
          @if (s.cancelled) { <span class="badge warn">{{ 'Cancelled' | t }}</span> }</p>
        @if (!s.cancelled) {
          <div class="table-wrap">
            <table>
              <thead><tr><th>{{ 'Product' | t }}</th><th class="num">{{ 'Sold' | t }}</th><th class="num">{{ 'Returned' | t }}</th><th class="num">{{ 'Return now' | t }}</th></tr></thead>
              <tbody>
                @for (i of s.items; track i.saleItemId) {
                  <tr><td>{{ i.productName }}</td><td class="num">{{ i.quantity }}</td><td class="num">{{ i.returnedQty }}</td>
                    <td class="num"><input appNum [decimals]="0" style="width:80px" [ngModel]="qty[i.saleItemId] || 0" (ngModelChange)="qty[i.saleItemId] = $event"></td></tr>
                }
              </tbody>
            </table>
          </div>
          <div class="form-grid">
            <label>{{ 'Reason' | t }} <input [ngModel]="reason" (ngModelChange)="reason = $event" maxlength="200"></label>
            <label>{{ 'Refund paid from' | t }}
              <select [ngModel]="method" (ngModelChange)="method = $event"><option value="Cash">{{ 'Cash' | t }}</option><option value="Bank">{{ 'Bank' | t }}</option></select>
            </label>
            <label>{{ 'Reference' | t }} <input [ngModel]="reference" (ngModelChange)="reference = $event" maxlength="100"></label>
            <label>{{ 'Put goods back in stock?' | t }}
              <select [ngModel]="restock" (ngModelChange)="restock = $event"><option [ngValue]="true">{{ 'Yes' | t }}</option><option [ngValue]="false">{{ 'No (damaged)' | t }}</option></select>
            </label>
          </div>
          <p class="muted"><small>{{ 'The refund is worked out by the server. It cannot be more than the customer has paid. Loan sales are refunded only up to what was repaid.' | t }}</small></p>
          <button type="button" class="btn primary" [disabled]="busy()" (click)="doReturn(s)">{{ 'Record return' | t }}</button>
          @if (!s.isLoan) {
            <button type="button" class="btn" [disabled]="busy()" (click)="doCancel(s)">{{ 'Cancel whole sale' | t }}</button>
            <p class="muted"><small>{{ 'Cancelling removes the sale from all totals and puts the stock back. It needs a reason (use the Reason box above). Only for sales with no returns, made after the books started.' | t }}</small></p>
          }
        }
      }
    </div>

    <h4>{{ 'Recorded returns' | t }}</h4>
    <div class="card table-wrap">
      <table>
        <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'Invoice' | t }}</th><th>{{ 'By' | t }}</th><th>{{ 'Reason' | t }}</th><th class="num">{{ 'Items' | t }}</th><th class="num">{{ 'Refund' | t }}</th><th>{{ 'Method' | t }}</th></tr></thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr><td>{{ r.createdAt | fdate:'datetime' }}</td><td>{{ r.invoice }}</td><td>{{ r.processedBy }}</td><td>{{ r.reason }}</td>
              <td class="num">{{ r.items }}</td><td class="num">{{ r.refundAmount | money }}</td><td>{{ r.refundMethod | t }}</td></tr>
          }
          @if (rows().length === 0) { <tr><td colspan="7" class="center muted">{{ 'No data.' | t }}</td></tr> }
        </tbody>
      </table>
    </div>
    <app-pager [page]="page()" [pageSize]="size" [total]="total()" (pageChange)="load($event)"></app-pager>
  `
})
export class FinanceReturnsComponent implements OnInit {
  private api = inject(ApiService);
  readonly sale = signal<SaleLookup | null>(null);
  readonly rows = signal<ReturnRow[]>([]);
  readonly page = signal(1);
  readonly total = signal(0);
  readonly size = 15;
  readonly error = signal('');
  readonly message = signal('');
  readonly busy = signal(false);
  invoice = '';
  qty: Record<string, number> = {};
  reason = '';
  method = 'Cash';
  reference = '';
  restock = true;

  ngOnInit(): void { this.load(1); }

  load(p: number): void {
    this.api.returns({ page: p, pageSize: this.size }).subscribe({
      next: r => { this.rows.set(r.items); this.total.set(r.total); this.page.set(r.page); }, error: e => this.error.set(errMsg(e))
    });
  }
  lookup(): void {
    this.error.set(''); this.message.set(''); this.qty = {};
    this.api.saleLookup(this.invoice).subscribe({ next: s => this.sale.set(s), error: e => { this.sale.set(null); this.error.set(errMsg(e)); } });
  }
  private done(msg: string): void { this.busy.set(false); this.message.set(msg); this.sale.set(null); this.invoice = ''; this.reason = ''; this.load(1); }

  doReturn(s: SaleLookup): void {
    const items = Object.entries(this.qty).filter(([, q]) => q > 0).map(([saleItemId, quantity]) => ({ saleItemId, quantity }));
    if (items.length === 0) { this.error.set('Enter a quantity to return.'); return; }
    this.busy.set(true); this.error.set('');
    this.api.addReturn({ saleId: s.id, items, reason: this.reason, refundMethod: this.method, reference: this.reference, restock: this.restock }).subscribe({
      next: () => this.done('Return recorded.'), error: e => { this.busy.set(false); this.error.set(errMsg(e)); }
    });
  }
  doCancel(s: SaleLookup): void {
    if (!confirm('Cancel this whole sale? This cannot be undone.')) return;
    this.busy.set(true); this.error.set('');
    this.api.cancelSale(s.id, this.reason).subscribe({
      next: () => this.done('Sale cancelled.'), error: e => { this.busy.set(false); this.error.set(errMsg(e)); }
    });
  }
}