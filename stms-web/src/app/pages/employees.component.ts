import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { EmployeeDetail, EmployeeFilter, EmployeePeriod, EmployeeRow, EmployeeSaleRow, EmployeeTotals } from '../core/employee.models';
import { Sale } from '../core/models';
import { errMsg, firstOfMonth, isoDate } from '../core/util';
import { TPipe } from '../core/t.pipe';
import { FdatePipe } from '../core/fdate.pipe';
import { MoneyPipe } from '../core/money.pipe';
import { ModalComponent } from '../shared/modal.component';
import { PagerComponent } from '../shared/pager.component';
import { PasswordFieldComponent } from '../shared/password-field.component';

// Admin only. Every number comes from the sales records on the server (see EmployeesController).
@Component({
  selector: 'app-employees',
  standalone: true,
  imports: [TPipe, FdatePipe, MoneyPipe, FormsModule, ModalComponent, PagerComponent, PasswordFieldComponent],
  template: `
    <div class="page-head">
      <h2>{{ 'Employees' | t }}</h2>
      <button type="button" class="btn primary" (click)="openCreate()">{{ 'Add employee' | t }}</button>
    </div>

    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    @if (message()) { <div class="alert success">{{ message() | t }}</div> }

    <div class="toolbar">
      @for (p of periods; track p.id) {
        <button type="button" class="btn small" [class.primary]="period() === p.id" (click)="setPeriod(p.id)">{{ p.name | t }}</button>
      }
      @if (period() === 'custom') {
        <label>{{ 'From' | t }} <input type="date" [ngModel]="from" (ngModelChange)="from = $event"></label>
        <label>{{ 'To' | t }} <input type="date" [ngModel]="to" (ngModelChange)="to = $event"></label>
        <button type="button" class="btn small primary" (click)="reload()">{{ 'Show' | t }}</button>
      }
      @if (!selected()) {
        <input type="search" [placeholder]="'Search name or username' | t" [ngModel]="search" (ngModelChange)="search = $event" (keyup.enter)="reload()">
      }
    </div>
    @if (range()) { <p class="muted">{{ range() }}</p> }

    @if (loading()) { <p class="muted">{{ 'Loading...' | t }}</p> }

    @if (!selected()) {
      <div class="card table-wrap">
        <table>
          <thead>
            <tr>
              <th>{{ 'Name' | t }}</th><th>{{ 'Username' | t }}</th><th>{{ 'Role' | t }}</th><th>{{ 'Status' | t }}</th>
              <th class="num">{{ 'Items sold' | t }}</th><th class="num">{{ 'Sales (ETB)' | t }}</th><th class="num">{{ 'Transactions' | t }}</th>
              <th class="num">{{ 'Returns' | t }}</th><th class="num">{{ 'Refunds (ETB)' | t }}</th><th class="num">{{ 'Net (ETB)' | t }}</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.id) {
              <tr>
                <td>{{ r.fullName }}</td>
                <td>{{ r.username }}</td>
                <td>{{ r.role }}</td>
                <td><span class="badge" [class.ok]="r.isActive" [class.warn]="!r.isActive">{{ (r.isActive ? 'Active' : 'Disabled') | t }}</span></td>
                <td class="num">{{ r.itemsSold | money:'':0 }}</td>
                <td class="num">{{ r.salesAmount | money:'' }}</td>
                <td class="num">{{ r.transactions | money:'':0 }}</td>
                <td class="num">{{ r.returns | money:'':0 }}</td>
                <td class="num">{{ r.refunds | money:'' }}</td>
                <td class="num"><strong>{{ r.netSales | money:'' }}</strong></td>
                <td class="num nowrap"><button type="button" class="btn small" (click)="open(r)">{{ 'Details' | t }}</button></td>
              </tr>
            }
            @if (!loading() && rows().length === 0) { <tr><td colspan="11" class="center muted">{{ 'No employees found.' | t }}</td></tr> }
          </tbody>
          @if (totals(); as t) {
            <tfoot>
              <tr>
                <th colspan="4">{{ 'Total' | t }}</th>
                <th class="num">{{ t.itemsSold | money:'':0 }}</th><th class="num">{{ t.salesAmount | money:'' }}</th><th class="num">{{ t.transactions | money:'':0 }}</th>
                <th class="num">{{ t.returns | money:'':0 }}</th><th class="num">{{ t.refunds | money:'' }}</th><th class="num">{{ t.netSales | money:'' }}</th><th></th>
              </tr>
            </tfoot>
          }
        </table>
      </div>
      <p class="muted"><small>{{ 'Cancelled sales are not counted. Returns and refunds are counted for the employee who made the original sale, on the day the return was recorded. Net = sales minus refunds.' | t }}</small></p>
    }

    @if (selected(); as e) {
      <div class="page-head">
        <h3>{{ e.fullName }} <small class="muted">({{ e.username }}, {{ e.role }})</small></h3>
        <div>
          <button type="button" class="btn ghost" (click)="selected.set(null)">{{ 'Back to all employees' | t }}</button>
          @if (e.role !== 'Admin') {
            <button type="button" class="btn" (click)="openEdit(e)">{{ 'Edit' | t }}</button>
            <button type="button" class="btn" (click)="openReset(e)">{{ 'Reset password' | t }}</button>
            <button type="button" class="btn" [class.danger]="e.isActive" (click)="toggle(e)">{{ (e.isActive ? 'Disable account' : 'Enable account') | t }}</button>
          }
        </div>
      </div>

      @if (detail(); as d) {
        <div class="grid kpis">
          <div class="card kpi"><span class="kpi-label">{{ 'Sales (ETB)' | t }}</span><span class="kpi-value">{{ d.row.salesAmount | money:'' }}</span></div>
          <div class="card kpi"><span class="kpi-label">{{ 'Transactions' | t }}</span><span class="kpi-value">{{ d.row.transactions | money:'':0 }}</span><span class="kpi-sub">{{ 'Average sale' | t }}: {{ d.averageSale | money:'' }}</span></div>
          <div class="card kpi"><span class="kpi-label">{{ 'Items sold' | t }}</span><span class="kpi-value">{{ d.row.itemsSold | money:'':0 }}</span></div>
          <div class="card kpi"><span class="kpi-label">{{ 'Returns' | t }}</span><span class="kpi-value">{{ d.row.returns | money:'':0 }}</span><span class="kpi-sub">{{ d.row.returnedItems | money:'':0 }} {{ 'items' | t }}</span></div>
          <div class="card kpi"><span class="kpi-label">{{ 'Refunds (ETB)' | t }}</span><span class="kpi-value">{{ d.row.refunds | money:'' }}</span></div>
          <div class="card kpi"><span class="kpi-label">{{ 'Net sales (ETB)' | t }}</span><span class="kpi-value">{{ d.row.netSales | money:'' }}</span>
            @if (d.row.cancelled > 0) { <span class="kpi-sub">{{ '{n} cancelled, not counted' | t:{ n: d.row.cancelled } }}</span> }</div>
        </div>
      }

      <div class="card table-wrap">
        <h3>{{ 'Sales history' | t }}</h3>
        <table>
          <thead>
            <tr><th>{{ 'Invoice' | t }}</th><th>{{ 'Date' | t }}</th><th>{{ 'Customer' | t }}</th><th class="num">{{ 'Items' | t }}</th>
              <th class="num">{{ 'Total' | t }}</th><th class="num">{{ 'Paid' | t }}</th><th class="num">{{ 'Refunded' | t }}</th><th>{{ 'Status' | t }}</th><th></th></tr>
          </thead>
          <tbody>
            @for (s of sales(); track s.id) {
              <tr [style.opacity]="s.isCancelled ? 0.55 : 1">
                <td class="nowrap">{{ s.invoiceNo }}</td>
                <td class="nowrap">{{ s.createdAt | fdate:'datetime' }}</td>
                <td>{{ s.customer }}</td>
                <td class="num">{{ s.itemCount | money:'':0 }}</td>
                <td class="num">{{ s.total | money:'' }}</td>
                <td class="num">{{ s.amountPaid | money:'' }}</td>
                <td class="num">{{ s.refunded > 0 ? (s.refunded | money:'') : '' }}</td>
                <td>
                  @if (s.isCancelled) { <span class="badge warn">{{ 'Cancelled' | t }}</span> }
                  @else { <span class="badge" [class.ok]="s.status === 'Paid'" [class.warn]="s.status !== 'Paid'">{{ s.status | t }}</span> }
                </td>
                <td class="num nowrap"><button type="button" class="btn small" (click)="openSale(s)">{{ 'Open' | t }}</button></td>
              </tr>
            }
            @if (!salesLoading() && sales().length === 0) { <tr><td colspan="9" class="center muted">{{ 'No sales in this period.' | t }}</td></tr> }
          </tbody>
        </table>
      </div>
      <app-pager [page]="page()" [pageSize]="pageSize" [total]="salesTotal()" (pageChange)="goTo($event)"></app-pager>
    }

    @if (sale(); as s) {
      <app-modal [title]="('Sale' | t) + ' ' + s.invoiceNo" [width]="640" (closed)="sale.set(null)">
        <p>
          <small class="muted">{{ s.createdAt | fdate:'datetime' }}, {{ s.salesperson }}</small>
          @if (s.customer) { <br>{{ 'Customer:' | t }} <strong>{{ s.customer.fullName }}</strong>, {{ s.customer.phone }} }
        </p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>{{ 'Item' | t }}</th><th class="num">{{ 'Qty' | t }}</th><th class="num">{{ 'Price' | t }}</th><th class="num">{{ 'VAT' | t }}</th><th class="num">{{ 'Total' | t }}</th></tr></thead>
            <tbody>
              @for (i of s.items; track i.sku) {
                <tr><td>{{ i.name }}</td><td class="num">{{ i.quantity | money:'':0 }}</td><td class="num">{{ i.unitPrice | money:'' }}</td>
                  <td class="num">{{ i.vatAmount | money:'' }}</td><td class="num">{{ i.lineTotal | money:'' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
        <div class="totals">
          <div><span>{{ 'Subtotal' | t }}</span><span>{{ s.subtotal | money:'' }}</span></div>
          <div><span>{{ 'VAT' | t }}</span><span>{{ s.vatTotal | money:'' }}</span></div>
          <div class="grand"><span>{{ 'Total' | t }}</span><span>{{ s.total | money:'' }}</span></div>
          <div><span>{{ 'Paid' | t }}</span><span>{{ s.amountPaid | money:'' }}</span></div>
        </div>
      </app-modal>
    }

    @if (form(); as f) {
      <app-modal [title]="f.mode === 'create' ? 'Add employee' : f.mode === 'edit' ? 'Edit employee' : 'Reset password'" [width]="440" (closed)="form.set(null)">
        @if (formError()) { <div class="alert error">{{ formError() | t }}</div> }
        @if (f.mode !== 'reset') {
          <div class="field"><label>{{ 'Full name' | t }}</label><input type="text" [(ngModel)]="fName"></div>
          <div class="field"><label>{{ 'Username' | t }}</label><input type="text" autocomplete="off" [(ngModel)]="fUser"></div>
        }
        @if (f.mode !== 'edit') {
          <div class="field"><label>{{ 'Password (8+ characters, letters and numbers)' | t }}</label><app-password-field [(value)]="fPass" autocomplete="off"></app-password-field></div>
          <p class="muted"><small>{{ 'Tell the employee this password. They can change it on My account.' | t }}</small></p>
        }
        <div class="modal-actions">
          <button type="button" class="btn ghost" (click)="form.set(null)">{{ 'Cancel' | t }}</button>
          <button type="button" class="btn primary" [disabled]="busy()" (click)="submitForm()">{{ 'Save' | t }}</button>
        </div>
      </app-modal>
    }
  `
})
export class EmployeesComponent implements OnInit {
  private api = inject(ApiService);

  readonly periods: { id: EmployeePeriod; name: string }[] = [
    { id: 'day', name: 'Today' }, { id: 'week', name: 'This week' }, { id: 'month', name: 'This month' }, { id: 'custom', name: 'Custom' }
  ];
  readonly period = signal<EmployeePeriod>('month');
  from = firstOfMonth();
  to = isoDate(new Date());
  search = '';

  readonly rows = signal<EmployeeRow[]>([]);
  readonly totals = signal<EmployeeTotals | null>(null);
  readonly range = signal('');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly message = signal('');

  readonly selected = signal<EmployeeRow | null>(null);
  readonly detail = signal<EmployeeDetail | null>(null);
  readonly sales = signal<EmployeeSaleRow[]>([]);
  readonly salesTotal = signal(0);
  readonly salesLoading = signal(false);
  readonly page = signal(1);
  readonly pageSize = 20;
  readonly sale = signal<Sale | null>(null);

  readonly form = signal<{ mode: 'create' | 'edit' | 'reset'; id?: string } | null>(null);
  readonly formError = signal('');
  fName = ''; fUser = ''; fPass = '';

  ngOnInit(): void { this.reload(); }

  private filter(): EmployeeFilter {
    return this.period() === 'custom'
      ? { period: 'custom', from: this.from, to: this.to }
      : { period: this.period() };
  }

  setPeriod(p: EmployeePeriod): void {
    this.period.set(p);
    if (p !== 'custom') this.reload();
  }

  reload(): void {
    this.error.set('');
    this.loading.set(true);
    this.api.employees({ ...this.filter(), search: this.search.trim() || undefined }).subscribe({
      next: r => {
        this.rows.set(r.rows); this.totals.set(r.totals);
        this.range.set(`${r.from} to ${r.to}`);
        this.loading.set(false);
        const cur = this.selected();
        if (cur) { const fresh = r.rows.find(x => x.id === cur.id); if (fresh) this.selected.set(fresh); this.loadDetail(); }
      },
      error: e => { this.error.set(errMsg(e)); this.loading.set(false); }
    });
  }

  open(r: EmployeeRow): void { this.selected.set(r); this.page.set(1); this.loadDetail(); }

  private loadDetail(): void {
    const e = this.selected();
    if (!e) return;
    this.api.employee(e.id, this.filter()).subscribe({ next: d => this.detail.set(d), error: x => this.error.set(errMsg(x)) });
    this.loadSales();
  }

  private loadSales(): void {
    const e = this.selected();
    if (!e) return;
    this.salesLoading.set(true);
    this.api.employeeSales(e.id, this.filter(), this.page(), this.pageSize).subscribe({
      next: r => { this.sales.set(r.items); this.salesTotal.set(r.total); this.salesLoading.set(false); },
      error: x => { this.error.set(errMsg(x)); this.salesLoading.set(false); }
    });
  }

  goTo(p: number): void { this.page.set(p); this.loadSales(); }

  openSale(s: EmployeeSaleRow): void {
    this.api.sale(s.id).subscribe({ next: x => this.sale.set(x), error: e => this.error.set(errMsg(e)) });
  }

  openCreate(): void { this.fName = ''; this.fUser = ''; this.fPass = ''; this.formError.set(''); this.form.set({ mode: 'create' }); }
  openEdit(e: EmployeeRow): void { this.fName = e.fullName; this.fUser = e.username; this.formError.set(''); this.form.set({ mode: 'edit', id: e.id }); }
  openReset(e: EmployeeRow): void { this.fPass = ''; this.formError.set(''); this.form.set({ mode: 'reset', id: e.id }); }

  submitForm(): void {
    const f = this.form();
    if (!f) return;
    this.busy.set(true); this.formError.set('');
    const done = (msg: string) => { this.busy.set(false); this.form.set(null); this.message.set(msg); this.reload(); };
    const fail = (e: unknown) => { this.busy.set(false); this.formError.set(errMsg(e)); };
    if (f.mode === 'create') this.api.createEmployee({ fullName: this.fName, username: this.fUser, password: this.fPass }).subscribe({ next: () => done('Employee added.'), error: fail });
    else if (f.mode === 'edit') this.api.updateEmployee(f.id!, { fullName: this.fName, username: this.fUser }).subscribe({ next: () => done('Employee updated.'), error: fail });
    else this.api.resetEmployeePassword(f.id!, this.fPass).subscribe({ next: () => done('Password reset.'), error: fail });
  }

  toggle(e: EmployeeRow): void {
    this.api.toggleUser(e.id).subscribe({
      next: () => { this.message.set(e.isActive ? 'Account disabled.' : 'Account enabled.'); this.reload(); },
      error: x => this.error.set(errMsg(x))
    });
  }
}