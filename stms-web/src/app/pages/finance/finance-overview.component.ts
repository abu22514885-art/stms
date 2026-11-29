import { Component, Input, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { FinanceSummary } from '../../core/finance.models';
import { errMsg, firstOfMonth, isoDate } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { MoneyPipe } from '../../core/money.pipe';

@Component({
  selector: 'app-finance-overview',
  standalone: true,
  imports: [FormsModule, TPipe, MoneyPipe],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    <div class="toolbar">
      <label>{{ 'From' | t }} <input type="date" [ngModel]="from" (ngModelChange)="from = $event"></label>
      <label>{{ 'To' | t }} <input type="date" [ngModel]="to" (ngModelChange)="to = $event"></label>
      <button type="button" class="btn small primary" (click)="load()">{{ 'Show' | t }}</button>
    </div>
    <p class="muted"><small>{{ 'Books start on' | t }} {{ startDate }}. {{ 'Management figures, not audited statements.' | t }}</small></p>
    @if (s(); as d) {
      <h4>{{ 'Profit for the period' | t }}</h4>
      <div class="grid kpis">
        <div class="kpi"><span>{{ 'Net sales' | t }}</span><strong>{{ d.netSales | money }}</strong></div>
        <div class="kpi"><span>{{ 'Cost of goods sold' | t }}</span><strong>{{ d.costOfSales | money }}</strong></div>
        <div class="kpi"><span>{{ 'Gross profit' | t }}</span><strong>{{ d.grossProfit | money }}</strong>
          @if (d.grossMarginPercent !== null && d.grossMarginPercent !== undefined) { <small>{{ d.grossMarginPercent }}%</small> }</div>
        <div class="kpi"><span>{{ 'Expenses' | t }}</span><strong>{{ d.operatingExpenses | money }}</strong></div>
        <div class="kpi"><span>{{ 'Net profit' | t }}</span><strong>{{ d.netProfit | money }}</strong></div>
      </div>
      <h4>{{ 'Position today' | t }}</h4>
      <div class="grid kpis">
        <div class="kpi"><span>{{ 'Cash' | t }}</span><strong>{{ d.cash | money }}</strong></div>
        <div class="kpi"><span>{{ 'Bank' | t }}</span><strong>{{ d.bank | money }}</strong></div>
        <div class="kpi"><span>{{ 'Customers owe you' | t }}</span><strong>{{ d.receivables | money }}</strong></div>
        <div class="kpi"><span>{{ 'Stock at cost' | t }}</span><strong>{{ d.inventory | money }}</strong></div>
        <div class="kpi"><span>{{ 'You owe suppliers' | t }}</span><strong>{{ d.payables | money }}</strong></div>
        <div class="kpi"><span>{{ 'VAT payable (net)' | t }}</span><strong>{{ d.vatPayable | money }}</strong></div>
      </div>
    }
  `
})
export class FinanceOverviewComponent implements OnInit {
  @Input() startDate = '';
  private api = inject(ApiService);
  readonly s = signal<FinanceSummary | null>(null);
  readonly error = signal('');
  from = firstOfMonth();
  to = isoDate(new Date());

  ngOnInit(): void { this.load(); }
  load(): void {
    this.error.set('');
    this.api.financeSummary({ from: this.from, to: this.to }).subscribe({
      next: d => this.s.set(d), error: e => this.error.set(errMsg(e))
    });
  }
}