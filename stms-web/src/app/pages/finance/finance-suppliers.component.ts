import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { PurchaseRow, SupplierPaymentRow, SupplierRow } from '../../core/finance.models';
import { Product } from '../../core/models';
import { errMsg, isoDate } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { MoneyPipe } from '../../core/money.pipe';
import { FdatePipe } from '../../core/fdate.pipe';
import { NumInputDirective } from '../../core/num-input.directive';
import { ModalComponent } from '../../shared/modal.component';
import { PagerComponent } from '../../shared/pager.component';

type View = 'suppliers' | 'purchases' | 'payments';

// Suppliers, stock purchases (these raise stock and the average cost) and payments to suppliers.
@Component({
  selector: 'app-finance-suppliers',
  standalone: true,
  imports: [FormsModule, TPipe, MoneyPipe, FdatePipe, NumInputDirective, ModalComponent, PagerComponent],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    @if (message()) { <div class="alert success">{{ message() | t }}</div> }
    <div class="sub-tabs">
      <button type="button" class="btn small" [class.primary]="view() === 'suppliers'" (click)="setView('suppliers')">{{ 'Suppliers' | t }}</button>
      <button type="button" class="btn small" [class.primary]="view() === 'purchases'" (click)="setView('purchases')">{{ 'Purchases' | t }}</button>
      <button type="button" class="btn small" [class.primary]="view() === 'payments'" (click)="setView('payments')">{{ 'Payments to suppliers' | t }}</button>
    </div>

    @if (view() === 'suppliers') {
      <div class="toolbar"><button type="button" class="btn small primary" (click)="openSupplier(null)">{{ 'Add supplier' | t }}</button></div>
      <div class="card table-wrap">
        <table>
          <thead><tr><th>{{ 'Name' | t }}</th><th>{{ 'Phone' | t }}</th><th>TIN</th><th class="num">{{ 'We owe' | t }}</th><th></th></tr></thead>
          <tbody>
            @for (s of suppliers(); track s.id) {
              <tr><td>{{ s.name }}</td><td>{{ s.phone }}</td><td>{{ s.tin }}</td><td class="num">{{ s.owed | money }}</td>
                <td><button type="button" class="btn small" (click)="openSupplier(s)">{{ 'Edit' | t }}</button>
                  <button type="button" class="btn small" (click)="openPay(s.id)">{{ 'Pay' | t }}</button></td></tr>
            }
            @if (suppliers().length === 0) { <tr><td colspan="5" class="center muted">{{ 'No data.' | t }}</td></tr> }
          </tbody>
        </table>
      </div>
    }

    @if (view() === 'purchases') {
      <div class="toolbar"><button type="button" class="btn small primary" (click)="openPurchase()">{{ 'Record purchase' | t }}</button></div>
      <div class="card table-wrap">
        <table>
          <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'Supplier' | t }}</th><th>{{ 'Invoice' | t }}</th><th>{{ 'Items' | t }}</th>
            <th class="num">{{ 'Total' | t }}</th><th class="num">{{ 'Paid' | t }}</th><th></th></tr></thead>
          <tbody>
            @for (p of purchases(); track p.id) {
              <tr [style.opacity]="p.voided ? 0.5 : 1">
                <td>{{ p.purchaseDate | fdate }}</td><td>{{ p.supplier }}</td><td>{{ p.invoiceRef }}</td>
                <td>@for (i of p.items; track $index) { <div>{{ i.product }} x {{ i.quantity }} @ {{ i.unitCost | money }}</div> }</td>
                <td class="num">{{ p.total | money }}</td><td class="num">{{ p.paid | money }}</td>
                <td>@if (p.voided) { <span class="badge warn">{{ 'Voided' | t }}</span> } @else {
                  <button type="button" class="btn small" (click)="openPay(p.supplierId, p.id)">{{ 'Pay' | t }}</button>
                  <button type="button" class="btn small" (click)="voiding.set({ kind: 'purchase', id: p.id, label: p.supplier + ' ' + (p.invoiceRef || '') })">{{ 'Void' | t }}</button> }</td>
              </tr>
            }
            @if (purchases().length === 0) { <tr><td colspan="7" class="center muted">{{ 'No data.' | t }}</td></tr> }
          </tbody>
        </table>
      </div>
      <app-pager [page]="page()" [pageSize]="size" [total]="total()" (pageChange)="loadPurchases($event)"></app-pager>
    }

    @if (view() === 'payments') {
      <div class="card table-wrap">
        <table>
          <thead><tr><th>{{ 'Date' | t }}</th><th>{{ 'Supplier' | t }}</th><th>{{ 'Method' | t }}</th><th>{{ 'Reference' | t }}</th><th class="num">{{ 'Amount' | t }}</th><th></th></tr></thead>
          <tbody>
            @for (p of payments(); track p.id) {
              <tr [style.opacity]="p.voided ? 0.5 : 1">
                <td>{{ p.paidDate | fdate }}</td><td>{{ p.supplier }}</td><td>{{ p.method | t }}</td><td>{{ p.reference }}</td><td class="num">{{ p.amount | money }}</td>
                <td>@if (p.voided) { <span class="badge warn">{{ 'Voided' | t }}</span> } @else {
                  <button type="button" class="btn small" (click)="voiding.set({ kind: 'payment', id: p.id, label: (p.supplier || '') + ' ' + p.amount })">{{ 'Void' | t }}</button> }</td>
              </tr>
            }
            @if (payments().length === 0) { <tr><td colspan="6" class="center muted">{{ 'No data.' | t }}</td></tr> }
          </tbody>
        </table>
      </div>
      <app-pager [page]="page()" [pageSize]="size" [total]="total()" (pageChange)="loadPayments($event)"></app-pager>
    }

    @if (editing()) {
      <app-modal [title]="(sf.id ? 'Edit supplier' : 'Add supplier') | t" [width]="460" (closed)="editing.set(false)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <div class="form-grid">
          <label>{{ 'Name' | t }} <input [ngModel]="sf.name" (ngModelChange)="sf.name = $event" maxlength="150"></label>
          <label>{{ 'Phone' | t }} <input [ngModel]="sf.phone" (ngModelChange)="sf.phone = $event" maxlength="30"></label>
          <label>TIN (10 {{ 'digits' | t }}) <input [ngModel]="sf.tin" (ngModelChange)="sf.tin = $event" maxlength="10"></label>
          <label>{{ 'Address' | t }} <input [ngModel]="sf.address" (ngModelChange)="sf.address = $event" maxlength="200"></label>
        </div>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="saveSupplier()">{{ 'Save' | t }}</button>
      </app-modal>
    }

    @if (buying()) {
      <app-modal [title]="'Record purchase' | t" [width]="680" (closed)="buying.set(false)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <div class="form-grid">
          <label>{{ 'Supplier' | t }}
            <select [ngModel]="pf.supplierId" (ngModelChange)="pf.supplierId = $event">
              <option value="">--</option>@for (s of suppliers(); track s.id) { <option [value]="s.id">{{ s.name }}</option> }
            </select>
          </label>
          <label>{{ 'Date' | t }} <input type="date" [ngModel]="pf.date" (ngModelChange)="pf.date = $event"></label>
          <label>{{ 'Supplier invoice no.' | t }} <input [ngModel]="pf.invoiceRef" (ngModelChange)="pf.invoiceRef = $event" maxlength="60"></label>
          <label>{{ 'VAT on the invoice' | t }} <input appNum [decimals]="2" [ngModel]="pf.vatAmount" (ngModelChange)="pf.vatAmount = $event"></label>
        </div>
        <h4>{{ 'Items' | t }}</h4>
        @for (l of pf.items; track $index; let i = $index) {
          <div class="form-grid">
            <label>{{ 'Product' | t }}
              <select [ngModel]="l.productId" (ngModelChange)="l.productId = $event">
                <option value="">--</option>@for (p of products(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }
              </select>
            </label>
            <label>{{ 'Quantity' | t }} <input appNum [decimals]="0" [ngModel]="l.quantity" (ngModelChange)="l.quantity = $event"></label>
            <label>{{ 'Cost per unit (before VAT)' | t }} <input appNum [decimals]="2" [ngModel]="l.unitCost" (ngModelChange)="l.unitCost = $event"></label>
            <label>&nbsp;<button type="button" class="btn small" (click)="removeLine(i)">{{ 'Remove' | t }}</button></label>
          </div>
        }
        <button type="button" class="btn small" (click)="addLine()">+ {{ 'Add item' | t }}</button>
        <p><strong>{{ 'Goods total' | t }}: {{ goods() | money }}</strong>, {{ 'invoice total' | t }}: {{ goods() + (pf.vatAmount || 0) | money }}</p>
        <p class="muted"><small>{{ 'The stock quantity goes up and the average cost is updated. The amount is owed to the supplier until you record a payment.' | t }}</small></p>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="savePurchase()">{{ 'Save' | t }}</button>
      </app-modal>
    }

    @if (paying()) {
      <app-modal [title]="'Pay supplier' | t" [width]="460" (closed)="paying.set(false)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <div class="form-grid">
          <label>{{ 'Date' | t }} <input type="date" [ngModel]="yf.date" (ngModelChange)="yf.date = $event"></label>
          <label>{{ 'Amount' | t }} <input appNum [decimals]="2" [ngModel]="yf.amount" (ngModelChange)="yf.amount = $event"></label>
          <label>{{ 'Paid from' | t }}
            <select [ngModel]="yf.method" (ngModelChange)="yf.method = $event"><option value="Cash">{{ 'Cash' | t }}</option><option value="Bank">{{ 'Bank' | t }}</option></select>
          </label>
          <label>{{ 'Reference' | t }} <input [ngModel]="yf.reference" (ngModelChange)="yf.reference = $event" maxlength="100"></label>
        </div>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="savePayment()">{{ 'Save' | t }}</button>
      </app-modal>
    }

    @if (voiding(); as v) {
      <app-modal [title]="'Void' | t" [width]="420" (closed)="voiding.set(null)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <p>{{ v.label }}</p>
        <label class="modal-label">{{ 'Reason' | t }} <input [ngModel]="reason" (ngModelChange)="reason = $event" maxlength="200"></label>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="doVoid(v)">{{ 'Void' | t }}</button>
      </app-modal>
    }
  `
})
export class FinanceSuppliersComponent implements OnInit {
  private api = inject(ApiService);
  readonly view = signal<View>('suppliers');
  readonly suppliers = signal<SupplierRow[]>([]);
  readonly purchases = signal<PurchaseRow[]>([]);
  readonly payments = signal<SupplierPaymentRow[]>([]);
  readonly products = signal<Product[]>([]);
  readonly page = signal(1);
  readonly total = signal(0);
  readonly size = 15;
  readonly error = signal('');
  readonly message = signal('');
  readonly modalError = signal('');
  readonly busy = signal(false);
  readonly editing = signal(false);
  readonly buying = signal(false);
  readonly paying = signal(false);
  readonly voiding = signal<{ kind: 'purchase' | 'payment'; id: string; label: string } | null>(null);
  sf = { id: '', name: '', phone: '', tin: '', address: '' };
  pf = this.blankPurchase();
  yf = { supplierId: '', purchaseId: '', date: isoDate(new Date()), amount: 0, method: 'Cash', reference: '' };
  reason = '';

  private blankPurchase() {
    return { supplierId: '', date: isoDate(new Date()), invoiceRef: '', vatAmount: 0, notes: '', items: [{ productId: '', quantity: 1, unitCost: 0 }] };
  }

  ngOnInit(): void { this.loadSuppliers(); }

  setView(v: View): void {
    this.view.set(v); this.page.set(1); this.total.set(0);
    if (v === 'suppliers') this.loadSuppliers();
    if (v === 'purchases') this.loadPurchases(1);
    if (v === 'payments') this.loadPayments(1);
  }
  loadSuppliers(): void { this.api.suppliers().subscribe({ next: s => this.suppliers.set(s), error: e => this.error.set(errMsg(e)) }); }
  loadPurchases(p: number): void {
    this.api.purchases({ page: p, pageSize: this.size }).subscribe({
      next: r => { this.purchases.set(r.items); this.total.set(r.total); this.page.set(r.page); }, error: e => this.error.set(errMsg(e))
    });
  }
  loadPayments(p: number): void {
    this.api.supplierPayments({ page: p, pageSize: this.size }).subscribe({
      next: r => { this.payments.set(r.items); this.total.set(r.total); this.page.set(r.page); }, error: e => this.error.set(errMsg(e))
    });
  }
  private refresh(): void { this.loadSuppliers(); this.setView(this.view()); }

  openSupplier(s: SupplierRow | null): void {
    this.sf = s ? { id: s.id, name: s.name, phone: s.phone || '', tin: s.tin || '', address: s.address || '' } : { id: '', name: '', phone: '', tin: '', address: '' };
    this.modalError.set(''); this.editing.set(true);
  }
  saveSupplier(): void {
    this.busy.set(true); this.modalError.set('');
    const body = { name: this.sf.name, phone: this.sf.phone, tin: this.sf.tin, address: this.sf.address };
    const req = this.sf.id ? this.api.updateSupplier(this.sf.id, body) : this.api.addSupplier(body);
    req.subscribe({
      next: () => { this.busy.set(false); this.editing.set(false); this.refresh(); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }

  openPurchase(): void {
    this.pf = this.blankPurchase(); this.modalError.set('');
    if (this.products().length === 0) {
      this.api.products({ page: 1, pageSize: 100 }).subscribe({ next: r => this.products.set(r.items), error: e => this.error.set(errMsg(e)) });
    }
    this.buying.set(true);
  }
  addLine(): void { this.pf.items.push({ productId: '', quantity: 1, unitCost: 0 }); }
  removeLine(i: number): void { if (this.pf.items.length > 1) this.pf.items.splice(i, 1); }
  goods(): number { return Math.round(this.pf.items.reduce((s, l) => s + (l.quantity || 0) * (l.unitCost || 0), 0) * 100) / 100; }
  savePurchase(): void {
    this.busy.set(true); this.modalError.set('');
    const items = this.pf.items.filter(l => l.productId).map(l => ({ productId: l.productId, quantity: l.quantity || 0, unitCost: l.unitCost || 0 }));
    this.api.addPurchase({ supplierId: this.pf.supplierId, date: this.pf.date, invoiceRef: this.pf.invoiceRef, vatAmount: this.pf.vatAmount || 0, notes: this.pf.notes, items }).subscribe({
      next: () => { this.busy.set(false); this.buying.set(false); this.message.set('Purchase saved.'); this.refresh(); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }

  openPay(supplierId: string, purchaseId = ''): void {
    this.yf = { supplierId, purchaseId, date: isoDate(new Date()), amount: 0, method: 'Cash', reference: '' };
    this.modalError.set(''); this.paying.set(true);
  }
  savePayment(): void {
    this.busy.set(true); this.modalError.set('');
    this.api.addSupplierPayment({ supplierId: this.yf.supplierId, purchaseId: this.yf.purchaseId || undefined, date: this.yf.date, amount: this.yf.amount || 0, method: this.yf.method, reference: this.yf.reference }).subscribe({
      next: () => { this.busy.set(false); this.paying.set(false); this.message.set('Payment saved.'); this.refresh(); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }

  doVoid(v: { kind: 'purchase' | 'payment'; id: string }): void {
    this.busy.set(true); this.modalError.set('');
    const req = v.kind === 'purchase' ? this.api.voidPurchase(v.id, this.reason) : this.api.voidSupplierPayment(v.id, this.reason);
    req.subscribe({
      next: () => { this.busy.set(false); this.voiding.set(null); this.reason = ''; this.refresh(); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }
}