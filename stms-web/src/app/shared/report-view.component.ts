import { Component, Input, signal } from '@angular/core';
import { ReportDoc } from '../core/models';
import { TPipe } from '../core/t.pipe';
import { PagerComponent } from './pager.component';

// Shows any report document as tables (the same shape the other reports use).
@Component({
  selector: 'app-report-view',
  standalone: true,
  imports: [TPipe, PagerComponent],
  template: `
    @if (doc; as d) {
      <div class="card">
        <h3>{{ d.title }}</h3>
        <p class="muted">{{ d.subtitle }}</p>
        @for (s of d.sections; track $index; let si = $index) {
          @if (s.heading) { <h4>{{ s.heading }}</h4> }
          <div class="table-wrap">
            <table>
              <thead><tr>@for (h of s.headers; track $index) { <th [class.num]="s.rightAlign[$index]">{{ h }}</th> }</tr></thead>
              <tbody>
                @for (row of shown(s.rows, si); track $index) {
                  <tr>@for (cell of row; track $index) { <td [class.num]="s.rightAlign[$index]">{{ cell }}</td> }</tr>
                }
                @if (s.rows.length === 0 && s.totals.length === 0) { <tr><td [attr.colspan]="s.headers.length" class="center muted">{{ 'No data.' | t }}</td></tr> }
              </tbody>
            </table>
          </div>
          <app-pager [page]="pageOf(si)" [pageSize]="pageSize" [total]="s.rows.length" (pageChange)="setPage(si, $event)"></app-pager>
          @if (s.totals.length > 0) {
            <div class="totals">@for (t of s.totals; track $index) { <div><span>{{ t.label }}</span><span>{{ t.value }}</span></div> }</div>
          }
        }
        @for (n of d.notes; track $index) { <p class="muted"><small>{{ n }}</small></p> }
      </div>
    }
  `
})
export class ReportViewComponent {
  @Input() doc: ReportDoc | null = null;
  readonly pageSize = 25;
  private pages = signal<Record<number, number>>({});

  pageOf(i: number): number { return this.pages()[i] ?? 1; }
  setPage(i: number, p: number): void { this.pages.update(x => ({ ...x, [i]: p })); }
  shown(rows: string[][], i: number): string[][] {
    const p = this.pageOf(i);
    return rows.slice((p - 1) * this.pageSize, p * this.pageSize);
  }
}