import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { FinanceStatus } from '../../core/finance.models';
import { errMsg } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { NumInputDirective } from '../../core/num-input.directive';
import { FinanceOverviewComponent } from './finance-overview.component';
import { FinanceReportsComponent } from './finance-reports.component';
import { FinanceExpensesComponent } from './finance-expenses.component';
import { FinanceSuppliersComponent } from './finance-suppliers.component';
import { FinanceReturnsComponent } from './finance-returns.component';
import { FinanceJournalComponent } from './finance-journal.component';
import { FinanceTaxComponent } from './finance-tax.component';

type Tab = 'overview' | 'reports' | 'expenses' | 'suppliers' | 'returns' | 'journal' | 'tax';

// Admin only. First visit: a one-time setup chooses the date from which the books start and the opening balances.
@Component({
  selector: 'app-finance',
  standalone: true,
  imports: [FormsModule, TPipe, NumInputDirective, FinanceOverviewComponent, FinanceReportsComponent, FinanceExpensesComponent,
    FinanceSuppliersComponent, FinanceReturnsComponent, FinanceJournalComponent, FinanceTaxComponent],
  template: `
    <div class="page-head"><h2>{{ 'Finance' | t }}</h2></div>
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    @if (loading()) { <p class="muted">{{ 'Loading...' | t }}</p> }

    @if (status(); as st) {
      @if (!st.started) {
        <div class="card">
          <h3>{{ 'Set up the books' | t }}</h3>
          <p class="muted">{{ 'Choose the day the accounts start. Sales, payments and stock changes from that day on are recorded automatically. Enter what the business had on that day. This is done once.' | t }}</p>
          <div class="toolbar">
            <label>{{ 'Start date' | t }} <input type="date" [ngModel]="startDate" (ngModelChange)="startDate = $event; suggest()"></label>
          </div>
          <p class="muted"><small>{{ 'Stock and unpaid loans are suggested from your records. Check them and change if needed. Anything else you owned or owed goes in Cash, Bank or Payable.' | t }}</small></p>
          <div class="toolbar">
            <label>{{ 'Cash in hand' | t }} <input appNum [decimals]="2" [ngModel]="cash" (ngModelChange)="cash = $event"></label>
            <label>{{ 'Bank balance' | t }} <input appNum [decimals]="2" [ngModel]="bank" (ngModelChange)="bank = $event"></label>
            <label>{{ 'Customers owe you' | t }} <input appNum [decimals]="2" [ngModel]="receivable" (ngModelChange)="receivable = $event"></label>
            <label>{{ 'Stock at cost' | t }} <input appNum [decimals]="2" [ngModel]="inventory" (ngModelChange)="inventory = $event"></label>
            <label>{{ 'You owe suppliers' | t }} <input appNum [decimals]="2" [ngModel]="payable" (ngModelChange)="payable = $event"></label>
          </div>
          <p class="muted"><small>{{ 'The difference between what you own and what you owe becomes the owner capital.' | t }}</small></p>
          <button type="button" class="btn primary" [disabled]="busy()" (click)="save()">{{ 'Start the books' | t }}</button>
        </div>
      } @else {
        <div class="tabs">
          @for (t of tabs; track t.id) {
            <button type="button" class="tab" [class.on]="tab() === t.id" (click)="tab.set(t.id)">{{ t.name | t }}</button>
          }
        </div>
        @switch (tab()) {
          @case ('overview') { <app-finance-overview [startDate]="st.startDate || ''" /> }
          @case ('reports') { <app-finance-reports [startDate]="st.startDate || ''" /> }
          @case ('expenses') { <app-finance-expenses /> }
          @case ('suppliers') { <app-finance-suppliers /> }
          @case ('returns') { <app-finance-returns /> }
          @case ('journal') { <app-finance-journal /> }
          @case ('tax') { <app-finance-tax /> }
        }
      }
    }
  `
})
export class FinanceComponent implements OnInit {
  private api = inject(ApiService);
  readonly status = signal<FinanceStatus | null>(null);
  readonly tab = signal<Tab>('overview');
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly tabs: { id: Tab; name: string }[] = [
    { id: 'overview', name: 'Overview' }, { id: 'reports', name: 'Reports' }, { id: 'expenses', name: 'Expenses' },
    { id: 'suppliers', name: 'Suppliers' }, { id: 'returns', name: 'Returns' }, { id: 'journal', name: 'Journal' }, { id: 'tax', name: 'Tax' }
  ];
  startDate = '';
  cash = 0; bank = 0; receivable = 0; inventory = 0; payable = 0;

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.api.financeStatus().subscribe({
      next: s => {
        this.status.set(s); this.loading.set(false);
        if (!s.started) { this.startDate = s.today; this.suggest(); }
      },
      error: e => { this.error.set(errMsg(e)); this.loading.set(false); }
    });
  }

  suggest(): void {
    if (!this.startDate) return;
    this.api.financeSetupSuggestion(this.startDate).subscribe({
      next: s => { this.inventory = s.inventory; this.receivable = s.receivable; },
      error: e => this.error.set(errMsg(e))
    });
  }

  save(): void {
    if (!this.startDate) { this.error.set('Choose the start date.'); return; }
    this.busy.set(true); this.error.set('');
    this.api.financeSetup({ startDate: this.startDate, cash: this.cash || 0, bank: this.bank || 0, receivable: this.receivable || 0, inventory: this.inventory || 0, payable: this.payable || 0 }).subscribe({
      next: () => { this.busy.set(false); this.load(); },
      error: e => { this.busy.set(false); this.error.set(errMsg(e)); }
    });
  }
}