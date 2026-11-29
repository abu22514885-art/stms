import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuditRow, FinAccount, JournalEntryView } from '../../core/finance.models';
import { errMsg, firstOfMonth, isoDate } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { MoneyPipe } from '../../core/money.pipe';
import { FdatePipe } from '../../core/fdate.pipe';
import { NumInputDirective } from '../../core/num-input.directive';
import { ModalComponent } from '../../shared/modal.component';
import { PagerComponent } from '../../shared/pager.component';

// Journal entries cannot be edited or deleted. A mistake is corrected with a reversing entry (manual entries only).
@Component({
  selector: 'app-finance-journal',
  standalone: true,
  imports: [FormsModule, TPipe, MoneyPipe, FdatePipe, NumInputDirective, ModalComponent, PagerComponent],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    @if (message()) { <div class="alert success">{{ message() | t }}</div> }
    <div class="sub-tabs">
      <button type="button" class="btn small" [class.primary]="view() === 'journal'" (click)="setView('journal')">{{ 'Journal' | t }}</button>
      <button type="button" class="btn small" [class.primary]="view() === 'audit'" (click)="setView('audit')">{{ 'Audit log' | t }}</button>
    </div>

    <div class="toolbar">
      <label>{{ 'From' | t }} <input type="date" [ngModel]="from" (ngModelChange)="from = $event"></label>
      <label>{{ 'To' | t }} <input type="date" [ngModel]="to" (ngModelChange)="to = $event"></label>
      @if (view() === 'journal') {
        <input type="search" [placeholder]="'Search memo' | t" [ngModel]="q" (ngModelChange)="q = $event" (keyup.enter)="go(1)">
        <button type="button" class="btn small primary" (click)="openManual()">{{ 'Manual entry' | t }}</button>
      }
      <button type="button" class="btn small" (click)="go(1)">{{ 'Show' | t }}</button>
    </div>

    @if (view() === 'journal') {
      @for (e of entries(); track e.id) {
        <div class="card" [style.opacity]="e.reversed ? 0.6 : 1">
          <p><strong>#{{ e.entryNo }}</strong> {{ e.entryDate | fdate }} · {{ e.sourceType }} · {{ e.memo }}
            @if (e.reversed) { <span class="badge warn">{{ 'Reversed' | t }}</span> }
            @if (e.sourceType === 'Manual' && !e.reversed) { <button type="button" class="btn small" (click)="reversing.set(e)">{{ 'Reverse' | t }}</button> }</p>
          <div class="table-wrap"><table>
            <thead><tr><th>{{ 'Account' | t }}</th><th class="num">{{ 'Debit' | t }}</th><th class="num">{{ 'Credit' | t }}</th></tr></thead>
            <tbody>@for (l of e.lines; track $index) {
              <tr><td>{{ l.code }} {{ l.name }}</td><td class="num">{{ l.debit ? (l.debit | money) : '' }}</td><td class="num">{{ l.credit ? (l.credit | money) : '' }}</td></tr>
            }</tbody>
          </table></div>
          <small class="muted">{{ e.createdBy }}</small>
        </div>
      }
      @if (entries().length === 0) { <p class="muted">{{ 'No data.' | t }}</p> }
    } @else {
      <div class="card table-wrap">
        <table>
          <thead><tr><th>{{ 'When' | t }}</th><th>{{ 'User' | t }}</th><th>{{ 'Action' | t }}</th><th>{{ 'Record' | t }}</th><th>{{ 'Details' | t }}</th></tr></thead>
          <tbody>
            @for (a of audit(); track a.id) {
              <tr><td>{{ a.createdAt | fdate:'datetime' }}</td><td>{{ a.user }}</td><td>{{ a.action }}</td><td>{{ a.entityType }}</td><td>{{ a.details }}</td></tr>
            }
            @if (audit().length === 0) { <tr><td colspan="5" class="center muted">{{ 'No data.' | t }}</td></tr> }
          </tbody>
        </table>
      </div>
    }
    <app-pager [page]="page()" [pageSize]="size" [total]="total()" (pageChange)="go($event)"></app-pager>

    @if (manual()) {
      <app-modal [title]="'Manual journal entry' | t" [width]="680" (closed)="manual.set(false)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <div class="form-grid">
          <label>{{ 'Date' | t }} <input type="date" [ngModel]="mf.date" (ngModelChange)="mf.date = $event"></label>
          <label>{{ 'Memo' | t }} <input [ngModel]="mf.memo" (ngModelChange)="mf.memo = $event" maxlength="200"></label>
        </div>
        @for (l of mf.lines; track $index; let i = $index) {
          <div class="form-grid">
            <label>{{ 'Account' | t }}
              <select [ngModel]="l.accountCode" (ngModelChange)="l.accountCode = $event">
                <option value="">--</option>@for (a of accounts(); track a.id) { <option [value]="a.code">{{ a.code }} {{ a.name }}</option> }
              </select>
            </label>
            <label>{{ 'Debit' | t }} <input appNum [decimals]="2" [ngModel]="l.debit" (ngModelChange)="l.debit = $event"></label>
            <label>{{ 'Credit' | t }} <input appNum [decimals]="2" [ngModel]="l.credit" (ngModelChange)="l.credit = $event"></label>
            <label>&nbsp;<button type="button" class="btn small" (click)="removeLine(i)">{{ 'Remove' | t }}</button></label>
          </div>
        }
        <button type="button" class="btn small" (click)="addLine()">+ {{ 'Add line' | t }}</button>
        <p><strong>{{ 'Debit' | t }} {{ dr() | money }} / {{ 'Credit' | t }} {{ cr() | money }}</strong>
          @if (dr() !== cr()) { <span class="badge warn">{{ 'Not balanced' | t }}</span> }</p>
        <button type="button" class="btn primary" [disabled]="busy() || dr() !== cr() || dr() === 0" (click)="saveManual()">{{ 'Post entry' | t }}</button>
      </app-modal>
    }
    @if (reversing(); as r) {
      <app-modal [title]="'Reverse entry' | t" [width]="420" (closed)="reversing.set(null)">
        @if (modalError()) { <div class="alert error">{{ modalError() | t }}</div> }
        <p>#{{ r.entryNo }} {{ r.memo }}</p>
        <label class="modal-label">{{ 'Reason' | t }} <input [ngModel]="reason" (ngModelChange)="reason = $event" maxlength="200"></label>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="doReverse(r)">{{ 'Reverse' | t }}</button>
      </app-modal>
    }
  `
})
export class FinanceJournalComponent implements OnInit {
  private api = inject(ApiService);
  readonly view = signal<'journal' | 'audit'>('journal');
  readonly entries = signal<JournalEntryView[]>([]);
  readonly audit = signal<AuditRow[]>([]);
  readonly accounts = signal<FinAccount[]>([]);
  readonly page = signal(1);
  readonly total = signal(0);
  readonly size = 10;
  readonly error = signal('');
  readonly message = signal('');
  readonly modalError = signal('');
  readonly busy = signal(false);
  readonly manual = signal(false);
  readonly reversing = signal<JournalEntryView | null>(null);
  from = firstOfMonth();
  to = isoDate(new Date());
  q = '';
  reason = '';
  mf = this.blank();

  private blank() {
    return { date: isoDate(new Date()), memo: '', lines: [{ accountCode: '', debit: 0, credit: 0 }, { accountCode: '', debit: 0, credit: 0 }] };
  }

  ngOnInit(): void { this.go(1); }

  setView(v: 'journal' | 'audit'): void { this.view.set(v); this.go(1); }
  go(p: number): void {
    this.error.set('');
    if (this.view() === 'journal') {
      this.api.journal({ from: this.from, to: this.to, q: this.q || undefined, page: p, pageSize: this.size }).subscribe({
        next: r => { this.entries.set(r.items); this.total.set(r.total); this.page.set(r.page); }, error: e => this.error.set(errMsg(e))
      });
    } else {
      this.api.audit({ from: this.from, to: this.to, page: p, pageSize: 20 }).subscribe({
        next: r => { this.audit.set(r.items); this.total.set(r.total); this.page.set(r.page); }, error: e => this.error.set(errMsg(e))
      });
    }
  }

  openManual(): void {
    this.mf = this.blank(); this.modalError.set('');
    if (this.accounts().length === 0) this.api.financeAccounts().subscribe({ next: a => this.accounts.set(a), error: e => this.error.set(errMsg(e)) });
    this.manual.set(true);
  }
  addLine(): void { this.mf.lines.push({ accountCode: '', debit: 0, credit: 0 }); }
  removeLine(i: number): void { if (this.mf.lines.length > 2) this.mf.lines.splice(i, 1); }
  dr(): number { return Math.round(this.mf.lines.reduce((s, l) => s + (l.debit || 0), 0) * 100) / 100; }
  cr(): number { return Math.round(this.mf.lines.reduce((s, l) => s + (l.credit || 0), 0) * 100) / 100; }

  saveManual(): void {
    this.busy.set(true); this.modalError.set('');
    const lines = this.mf.lines.filter(l => l.accountCode).map(l => ({ accountCode: l.accountCode, debit: l.debit || 0, credit: l.credit || 0 }));
    this.api.manualEntry({ date: this.mf.date, memo: this.mf.memo, lines }).subscribe({
      next: () => { this.busy.set(false); this.manual.set(false); this.message.set('Entry posted.'); this.go(1); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }
  doReverse(r: JournalEntryView): void {
    this.busy.set(true); this.modalError.set('');
    this.api.reverseEntry(r.id, this.reason).subscribe({
      next: () => { this.busy.set(false); this.reversing.set(null); this.reason = ''; this.go(this.page()); },
      error: e => { this.busy.set(false); this.modalError.set(errMsg(e)); }
    });
  }
}