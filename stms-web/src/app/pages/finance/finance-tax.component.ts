import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { TaxSettings } from '../../core/finance.models';
import { errMsg } from '../../core/util';
import { TPipe } from '../../core/t.pipe';
import { NumInputDirective } from '../../core/num-input.directive';

// Nothing here is assumed: registration, threshold and filing frequency stay empty until the owner (or their accountant) enters them.
@Component({
  selector: 'app-finance-tax',
  standalone: true,
  imports: [FormsModule, TPipe, NumInputDirective],
  template: `
    @if (error()) { <div class="alert error">{{ error() | t }}</div> }
    @if (message()) { <div class="alert success">{{ message() | t }}</div> }
    @if (s(); as d) {
      <div class="card">
        <h3>{{ 'Tax settings' | t }}</h3>
        <p class="muted">{{ 'These are used on the VAT report. They are not guessed: leave a field empty if you do not know it.' | t }}</p>
        <p class="muted"><small>{{ 'VAT rate used on sales' | t }}: {{ d.vatRatePercent }}% ({{ 'change it in Settings' | t }}). TIN: {{ d.companyTin || '-' }}</small></p>
        <div class="form-grid">
          <label>{{ 'Registered for VAT?' | t }}
            <select [ngModel]="f.vatRegistered" (ngModelChange)="f.vatRegistered = $event">
              <option value="">{{ 'Not set' | t }}</option><option value="yes">{{ 'Yes' | t }}</option><option value="no">{{ 'No' | t }}</option>
            </select>
          </label>
          <label>{{ 'VAT registration number' | t }} <input [ngModel]="f.vatNumber" (ngModelChange)="f.vatNumber = $event" maxlength="50"></label>
          <label>{{ 'Taxpayer name' | t }} <input [ngModel]="f.taxpayerName" (ngModelChange)="f.taxpayerName = $event" maxlength="150"></label>
          <label>{{ 'Filing frequency' | t }}
            <select [ngModel]="f.filingFrequency" (ngModelChange)="f.filingFrequency = $event">
              <option value="">{{ 'Not set' | t }}</option><option value="monthly">{{ 'Monthly' | t }}</option><option value="quarterly">{{ 'Quarterly' | t }}</option><option value="annual">{{ 'Annual' | t }}</option>
            </select>
          </label>
          <label>{{ 'Registration threshold (ETB)' | t }} <input appNum [decimals]="2" [ngModel]="f.vatThreshold" (ngModelChange)="f.vatThreshold = $event"></label>
          <label>{{ 'Fiscal year starts (MM-DD)' | t }} <input [ngModel]="f.fiscalYearStart" (ngModelChange)="f.fiscalYearStart = $event" placeholder="07-08" maxlength="5"></label>
        </div>
        <p class="muted"><small>{{ 'A threshold of' | t }} {{ d.suggestedThreshold }} {{ 'ETB was used in recent rules, but confirm the current figure with your accountant or the tax authority before relying on it.' | t }}</small></p>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="save()">{{ 'Save' | t }}</button>
      </div>
      <div class="card">
        <h3>{{ 'Please confirm with an accountant' | t }}</h3>
        <p class="muted">{{ 'This system keeps management records. It does not claim full compliance with Ethiopian tax law. These points are not built in:' | t }}</p>
        <ul>@for (c of d.confirmationNeeded; track $index) { <li>{{ c }}</li> }</ul>
      </div>
    }
  `
})
export class FinanceTaxComponent implements OnInit {
  private api = inject(ApiService);
  readonly s = signal<TaxSettings | null>(null);
  readonly error = signal('');
  readonly message = signal('');
  readonly busy = signal(false);
  f = { vatRegistered: '', vatNumber: '', taxpayerName: '', filingFrequency: '', vatThreshold: null as number | null, fiscalYearStart: '' };

  ngOnInit(): void {
    this.api.taxSettings().subscribe({
      next: d => {
        this.s.set(d);
        const n = parseFloat(d.vatThreshold);
        this.f = { vatRegistered: d.vatRegistered || '', vatNumber: d.vatNumber || '', taxpayerName: d.taxpayerName || '', filingFrequency: d.filingFrequency || '',
          vatThreshold: isNaN(n) ? null : n, fiscalYearStart: d.fiscalYearStart || '' };
      },
      error: e => this.error.set(errMsg(e))
    });
  }
  save(): void {
    this.busy.set(true); this.error.set(''); this.message.set('');
    this.api.saveTaxSettings(this.f).subscribe({
      next: () => { this.busy.set(false); this.message.set('Saved.'); },
      error: e => { this.busy.set(false); this.error.set(errMsg(e)); }
    });
  }
}