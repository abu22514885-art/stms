import { Component, computed, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon } from '@ng-icons/core';
import { TPipe } from '../core/t.pipe';

export type PwLevel = 'empty' | 'weak' | 'medium' | 'strong';

// Password box with a show/hide button, live checks and a traffic-light strength bar
// (red = does not meet the rules, yellow = acceptable, green = strong).
// The server still checks every rule; this only helps the person while typing.
@Component({
  selector: 'app-password-field',
  standalone: true,
  imports: [FormsModule, NgIcon, TPipe],
  styles: [`
    .bars { display: flex; gap: 4px; margin: 8px 0 4px; }
    .bars i { flex: 1; height: 5px; border-radius: 3px; background: var(--border); transition: background .2s; }
    .bars.weak i:nth-child(1) { background: var(--red); }
    .bars.medium i:nth-child(-n+2) { background: var(--yellow); }
    .bars.strong i { background: var(--green); }
    .level { font-size: 13px; font-weight: 700; }
    .level.weak { color: var(--red); }
    .level.medium { color: var(--warn); }
    .level.strong { color: var(--green); }
    ul { list-style: none; margin: 6px 0 0; padding: 0; font-size: 12px; }
    li { padding-left: 18px; position: relative; color: var(--red); }
    li::before { content: '\\2715'; position: absolute; left: 0; }
    li.ok { color: var(--green); }
    li.ok::before { content: '\\2713'; }
  `],
  template: `
    <div class="password-field">
      <input [type]="show() ? 'text' : 'password'" [attr.autocomplete]="autocomplete()" [ngModel]="value()"
             (ngModelChange)="value.set($event)" (keyup.enter)="enter.emit()">
      <button type="button" class="password-toggle" (click)="show.set(!show())"
              [attr.aria-label]="(show() ? 'Hide password' : 'Show password') | t" [title]="(show() ? 'Hide password' : 'Show password') | t">
        <ng-icon [name]="show() ? 'lucideEyeOff' : 'lucideEye'" size="19"></ng-icon>
      </button>
    </div>
    @if (meter() && value()) {
      <div class="bars" [class]="'bars ' + level()"><i></i><i></i><i></i></div>
      <span class="level" [class]="'level ' + level()">{{ label() | t }}</span>
      <ul>
        @for (c of checks(); track c.text) { <li [class.ok]="c.ok">{{ c.text | t }}</li> }
      </ul>
    }
  `
})
export class PasswordFieldComponent {
  readonly value = model<string>('');
  readonly autocomplete = input('new-password');
  readonly meter = input(true);
  readonly minLength = input(8);
  readonly needMix = input(true);   // letters and numbers required
  readonly enter = output<void>();
  readonly show = signal(false);

  readonly checks = computed(() => {
    const v = this.value() ?? '';
    const list = [{ text: `At least ${this.minLength()} characters`, ok: v.length >= this.minLength() }];
    if (this.needMix()) {
      list.push({ text: 'Contains a letter', ok: /[A-Za-z]/.test(v) });
      list.push({ text: 'Contains a number', ok: /[0-9]/.test(v) });
    }
    return list;
  });

  /** true when every rule is met */
  readonly valid = computed(() => this.checks().every(c => c.ok));

  readonly level = computed<PwLevel>(() => {
    const v = this.value() ?? '';
    if (!v) return 'empty';
    if (!this.valid()) return 'weak';
    const bonus = [v.length >= 12, /[a-z]/.test(v) && /[A-Z]/.test(v), /[^A-Za-z0-9]/.test(v)].filter(Boolean).length;
    return bonus >= 2 ? 'strong' : 'medium';
  });

  readonly label = computed(() => {
    switch (this.level()) {
      case 'weak': return 'Weak: does not meet the requirements';
      case 'medium': return 'Medium: acceptable, but could be stronger';
      case 'strong': return 'Strong password';
      default: return '';
    }
  });
}