import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { ExpenseRow, FinAccount } from '../../core/finance.models';
import { errMsg, firstOfMonth, isoDate } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { MoneyPipe } from '../../core/money.pipe';
import { FdatePipe } from '../../core/fdate.pipe';
import { NumInputDirective } from '../../core/num-input.directive';
import { ModalComponent } from '../../shared/modal.component';
import { PagerComponent } from '../../shared/pager.component';

@Component({
  selector: 'app-finance-expenses',
  standalone: true,
  imports: [FormsModule, TPipe, MoneyPipe, FdatePipe, NumInputDirective, ModalComponent, PagerComponent],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    <div class="toolbar">
      <label>{{ 'From' | t }} <input type="date" [ngModel]="from" (ngModelChange)="from = $event"></label>
      <label>{{ 'To' | t }} <input type="date" [ngModel]="to" (ngModelChange)="to = $event"></label>
      <button type="button" class="btn small" (click)="go(1)">{{ 'Show' | t }}</button>
      <button type="button" class="btn small primary" (click)="openAdd()">{{ 'Add expense' | t }}</button>
    </div>
    <div class="card table-wrap">
      <table>
        <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'Category' | t }}</th><th>{{ 'Description' | t }}</th><th>{{ 'Paid to' | t }}</th><th>{{ 'Method' | t }}</th>
          <th class="num">{{ 'Amount' | t }}</th><th class="num">VAT</th><th></th></tr></thead>
        <tbody>
          @for (r of rows(); track r.id) {
            <tr [style.opacity]="r.voided ? 0.5 : 1">
              <td>{{ r.expenseDate | fdate }}</td><td>{{ r.account }}</td><td>{{ r.description }}</td><td>{{ r.payee }}</td><td>{{ r.method | t }}</td>
              <td class="num">{{ r.amount | money }}</td><td class="num">{{ r.vatAmount | money }}</td>
              <td>@if (r.voided) { <span class="badge warn">{{ 'Voided' | t }}</span> } @else { <button type="button" class="btn small" (click)="voiding.set(r)">{{ 'Void' | t }}</button> }</td>
            </tr>
          }
          @if (rows().length === 0) { <tr><td colspan="8" class="center muted">{{ 'No data.' | t }}</td></tr> }
        </tbody>
      </table>
    </div>
    <app-pager [page]="page()" [pageSize]="size" [total]="total()" (pageChange)="go($event)"></app-pager>

    @if (adding()) {
      <app-modal [title]="'Add expense' | t" [width]="520" (closed)="adding.set(false)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <div class="form-grid">
          <label>{{ 'Date' | t }} <input type="date" [ngModel]="f.date" (ngModelChange)="f.date = $event"></label>
          <label>{{ 'Category' | t }}
            <select [ngModel]="f.accountCode" (ngModelChange)="f.accountCode = $event">
              @for (a of accounts(); track a.id) { <option [value]="a.code">{{ a.code }} {{ a.name }}</option> }
            </select>
          </label>
          <label>{{ 'Amount (before VAT)' | t }} <input appNum [decimals]="2" [ngModel]="f.amount" (ngModelChange)="f.amount = $event"></label>
          <label>{{ 'VAT paid on it' | t }} <input appNum [decimals]="2" [ngModel]="f.vatAmount" (ngModelChange)="f.vatAmount = $event"></label>
          <label>{{ 'Paid from' | t }}
            <select [ngModel]="f.method" (ngModelChange)="f.method = $event"><option value="Cash">{{ 'Cash' | t }}</option><option value="Bank">{{ 'Bank' | t }}</option></select>
          </label>
          <label>{{ 'Paid to' | t }} <input [ngModel]="f.payee" (ngModelChange)="f.payee = $event" maxlength="150"></label>
          <label>{{ 'Description' | t }} <input [ngModel]="f.description" (ngModelChange)="f.description = $event" maxlength="300"></label>
          <label>{{ 'Reference' | t }} <input [ngModel]="f.reference" (ngModelChange)="f.reference = $event" maxlength="100"></label>
        </div>
        <p class="muted"><small>{{ 'Total paid' | t }}: {{ (f.amount || 0) + (f.vatAmount || 0) | money }}</small></p>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="save()">{{ 'Save' | t }}</button>
      </app-modal>
    }
    @if (voiding(); as v) {
      <app-modal [title]="'Void expense' | t" [width]="420" (closed)="voiding.set(null)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <p>{{ v.description }} ({{ v.amount | money }})</p>
        <label>{{ 'Reason' | t }} <input [ngModel]="reason" (ngModelChange)="reason = $event" maxlength="200"></label>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="doVoid(v)">{{ 'Void' | t }}</button>
      </app-modal>
    }
  `
})
export class FinanceExpensesComponent implements OnInit {
  private api = inject(ApiService);
  readonly rows = signal<ExpenseRow[]>([]);
  readonly accounts = signal<FinAccount[]>([]);
  readonly page = signal(1);
  readonly total = signal(0);
  readonly size = 20;
  readonly error = signal('');
  readonly modalError = signal('');
  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly voiding = signal<ExpenseRow | null>(null);
  from = firstOfMonth();
  to = isoDate(new Date());
  reason = '';
  f = this.blank();

  private blank() { return { date: isoDate(new Date()), accountCode: '', amount: 0, vatAmount: 0, method: 'Cash', payee: '', description: '', reference: '' }; }

  ngOnInit(): void {
    this.api.financeAccounts('Expense').subscribe({ next: a => this.accounts.set(a), error: e => this.error.set(errMsg(e)) });
    this.go(1);
  }
  go(p: number): void {
    this.api.expenses({ from: this.from, to: this.to, page: p, pageSize: this.size }).subscribe({
      next: r => { this.rows.set(r.items); this.total.set(r.total); this.page.set(r.page); },
      error: e => this.error.set(errMsg(e))
    });
  }
  openAdd(): void { this.f = this.blank(); this.f.accountCode = this.accounts()[0]?.code ?? ''; this.modalError.set(''); this.adding.set(true); }
  save(): void {
    this.busy.set(true); this.modalError.set('');
    this.api.addExpense({ ...this.f, amount: this.f.amount || 0, vatAmount: this.f.vatAmount || 0 }).subscribe({
      next: () => { this.busy.set(false); this.adding.set(false); this.go(1); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }
  doVoid(v: ExpenseRow): void {
    this.busy.set(true); this.modalError.set('');
    this.api.voidExpense(v.id, this.reason).subscribe({
      next: () => { this.busy.set(false); this.voiding.set(null); this.reason = ''; this.go(this.page()); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }
}