import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { safeReturnUrl } from '../../core/auth/auth.guard';
import { toBackendError } from '../../core/supabase/backend-error';

type Mode = 'signin' | 'signup' | 'magic' | 'reset';

const MIN_PASSWORD = 8;

@Component({
  selector: 'app-login',
  imports: [FormsModule, RouterLink],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly returnUrl = safeReturnUrl(inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl'));

  readonly minPassword = MIN_PASSWORD;
  readonly mode = signal<Mode>('signin');
  readonly name = signal('');
  readonly email = signal('');
  readonly password = signal('');
  readonly showPassword = signal(false);
  readonly pending = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly title = computed(() => ({
    signin: 'Sign in',
    signup: 'Create your account',
    magic: 'Sign in with a link',
    reset: 'Reset your password',
  })[this.mode()]);

  readonly submitLabel = computed(() => ({
    signin: 'Sign in',
    signup: 'Create account',
    magic: 'Email me a link',
    reset: 'Send reset link',
  })[this.mode()]);

  readonly needsPassword = computed(() => this.mode() === 'signin' || this.mode() === 'signup');
  readonly canSubmit = computed(() => {
    if (this.pending() || !/^\S+@\S+\.\S+$/.test(this.email().trim())) return false;
    if (this.mode() === 'signup') return this.password().length >= MIN_PASSWORD;
    if (this.mode() === 'signin') return this.password().length > 0;
    return true;
  });

  setMode(mode: Mode): void {
    this.mode.set(mode);
    this.error.set(null);
    this.notice.set(null);
  }

  async submit(): Promise<void> {
    if (!this.canSubmit()) return;
    this.pending.set(true);
    this.error.set(null);
    this.notice.set(null);
    const email = this.email().trim();
    try {
      switch (this.mode()) {
        case 'signin':
          await this.auth.signInWithPassword(email, this.password());
          await this.router.navigateByUrl(this.returnUrl);
          break;
        case 'signup':
          if (await this.auth.signUp(email, this.password(), this.name().trim() || undefined)) {
            this.notice.set(`We sent a confirmation link to ${email}. Open it to finish creating your account.`);
            this.password.set('');
          } else {
            await this.router.navigateByUrl(this.returnUrl);
          }
          break;
        case 'magic':
          await this.auth.signInWithMagicLink(email);
          this.notice.set(`Check ${email} for a sign-in link.`);
          break;
        case 'reset':
          await this.auth.resetPassword(email);
          this.notice.set(`If an account exists for ${email}, a reset link is on its way.`);
          break;
      }
    } catch (err) {
      this.error.set(friendly(toBackendError(err).message));
    } finally {
      this.pending.set(false);
    }
  }
}

function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Wrong email or password.';
  if (m.includes('email not confirmed')) return 'Confirm your email first: open the link we sent you, then sign in.';
  if (m.includes('already registered')) return 'An account with this email already exists. Sign in instead.';
  if (m.includes('rate limit')) return 'Too many emails were sent. Please wait a while and try again.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'Could not reach the server. Check your connection.';
  return message;
}
