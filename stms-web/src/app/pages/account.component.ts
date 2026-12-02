import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { errMsg } from '../core/util';
import { TPipe } from '../core/t.pipe';
import { AppearanceComponent } from '../shared/appearance.component';
import { PasswordFieldComponent } from '../shared/password-field.component';

// Every signed-in user: change own username and password, choose theme and font.
@Component({
  selector: 'app-account',
  standalone: true,
  imports: [TPipe, FormsModule, AppearanceComponent, PasswordFieldComponent],
  template: `
    <div class="page-head"><h2>{{ 'My account' | t }}</h2></div>

    @if (me(); as m) {
      <div class="card">
        <h3>{{ 'Profile' | t }}</h3>
        <p><strong>{{ m.fullName }}</strong><br><span class="muted">{{ m.role }}, {{ 'username' | t }}: {{ m.username }}</span></p>
      </div>
    }

    <div class="card">
      <h3>{{ 'Change username' | t }}</h3>
      @if (userError()) { <div class="alert error">{{ userError() | t }}</div> }
      @if (userOk()) { <div class="alert success">{{ userOk() | t }}</div> }
      <p class="muted">{{ 'Your sales and history stay linked to you. Only the login name changes.' | t }}</p>
      <div class="field"><label>{{ 'New username' | t }}</label><input type="text" autocomplete="username" [(ngModel)]="newUsername"></div>
      <div class="field"><label>{{ 'Current password' | t }}</label><app-password-field [(value)]="userPw" autocomplete="current-password" [meter]="false"></app-password-field></div>
      <button type="button" class="btn primary" [disabled]="busy()" (click)="saveUsername()">{{ 'Change username' | t }}</button>
    </div>

    <div class="card">
      <h3>{{ 'Change password' | t }}</h3>
      @if (pwError()) { <div class="alert error">{{ pwError() | t }}</div> }
      @if (pwOk()) { <div class="alert success">{{ pwOk() | t }}</div> }
      <div class="field"><label>{{ 'Current password' | t }}</label><app-password-field [(value)]="curPw" autocomplete="current-password" [meter]="false"></app-password-field></div>
      <div class="field"><label>{{ 'New password (8+ characters, letters and numbers)' | t }}</label><app-password-field #np [(value)]="newPw"></app-password-field></div>
      <div class="field"><label>{{ 'Repeat new password' | t }}</label><app-password-field [(value)]="newPw2" [meter]="false"></app-password-field>
        @if (newPw2 && newPw !== newPw2) { <small style="color:var(--red)">{{ 'The two new passwords are not the same.' | t }}</small> }
        @if (newPw2 && newPw === newPw2) { <small style="color:var(--green)">{{ 'Passwords match.' | t }}</small> }
      </div>
      <button type="button" class="btn primary" [disabled]="busy() || !np.valid() || newPw !== newPw2" (click)="savePassword()">{{ 'Change password' | t }}</button>
    </div>

    <app-appearance></app-appearance>
  `
})
export class AccountComponent implements OnInit {
  private api = inject(ApiService);

  readonly me = signal<{ fullName: string; username: string; role: string } | null>(null);
  readonly busy = signal(false);
  readonly userError = signal(''); readonly userOk = signal('');
  readonly pwError = signal(''); readonly pwOk = signal('');

  newUsername = ''; userPw = '';
  curPw = ''; newPw = ''; newPw2 = '';

  ngOnInit(): void { this.api.accountMe().subscribe({ next: m => this.me.set(m), error: () => {} }); }

  saveUsername(): void {
    this.userError.set(''); this.userOk.set('');
    this.busy.set(true);
    this.api.changeUsername(this.newUsername, this.userPw).subscribe({
      next: r => {
        this.busy.set(false);
        this.userOk.set('Username changed. Use it the next time you log in.');
        this.me.update(m => (m ? { ...m, username: r.username } : m));
        this.newUsername = ''; this.userPw = '';
      },
      error: e => { this.busy.set(false); this.userError.set(errMsg(e)); }
    });
  }

  savePassword(): void {
    this.pwError.set(''); this.pwOk.set('');
    if (this.newPw !== this.newPw2) { this.pwError.set('The two new passwords are not the same.'); return; }
    this.busy.set(true);
    this.api.changePassword(this.curPw, this.newPw).subscribe({
      next: () => {
        this.busy.set(false);
        this.pwOk.set('Password changed.');
        this.curPw = ''; this.newPw = ''; this.newPw2 = '';
      },
      error: e => { this.busy.set(false); this.pwError.set(errMsg(e)); }
    });
  }
}