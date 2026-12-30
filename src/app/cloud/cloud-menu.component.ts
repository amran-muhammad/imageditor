import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth/auth.service';
import { VersionSummary } from '../core/projects/project.repository';
import { toBackendError } from '../core/supabase/backend-error';
import { timeAgo } from '../shared/time-ago';
import { CloudSyncService } from './cloud-sync.service';

type Panel = 'none' | 'cloud' | 'account';

const STATUS_TEXT: Record<string, string> = {
  idle: 'Saved', saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…',
  offline: 'Offline, will retry', error: 'Save failed', conflict: 'Changed elsewhere',
};

/** Cloud status, save, versions and account controls, shown in the editor toolbar. */
@Component({
  selector: 'app-cloud-menu',
  templateUrl: './cloud-menu.component.html',
  styleUrl: './cloud-menu.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CloudMenuComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef<HTMLElement>);
  readonly cloud = inject(CloudSyncService);

  readonly available = this.auth.available;
  readonly signedIn = this.auth.isSignedIn;
  readonly ready = this.auth.ready;
  readonly email = computed(() => this.auth.user()?.email ?? '');
  readonly initial = computed(() => (this.email()[0] ?? '?').toUpperCase());

  readonly panel = signal<Panel>('none');
  readonly versions = signal<VersionSummary[] | null>(null);
  readonly versionsError = signal<string | null>(null);
  readonly label = signal('');

  readonly status = this.cloud.status;
  readonly statusText = computed(() => {
    const s = this.status();
    return s && s !== 'local' ? STATUS_TEXT[s] : '';
  });
  readonly tone = computed(() => {
    const s = this.status();
    if (s === 'error' || s === 'conflict') return 'bad';
    if (s === 'offline' || s === 'dirty' || s === 'saving') return 'warn';
    return 'ok';
  });
  readonly savedAgo = computed(() => {
    const t = this.cloud.lastSavedAt();
    return t ? timeAgo(new Date(t).toISOString()) : null;
  });

  readonly kindLabel: Record<string, string> = { manual: 'Saved version', autosave: 'Auto checkpoint', restore: 'Before restore' };
  readonly timeAgo = timeAgo;

  toggle(p: Panel): void {
    const next = this.panel() === p ? 'none' : p;
    this.panel.set(next);
    if (next === 'cloud' && this.cloud.projectId()) void this.loadVersions();
  }

  signIn(): void {
    void this.router.navigate(['/login'], { queryParams: { returnUrl: this.router.url } });
  }

  openProjects(): void {
    this.panel.set('none');
    void this.router.navigateByUrl('/projects');
  }

  async signOut(): Promise<void> {
    this.panel.set('none');
    await this.auth.signOut();
  }

  async saveToCloud(): Promise<void> {
    await this.cloud.saveCurrentToCloud().catch(() => undefined);
  }

  async saveVersion(): Promise<void> {
    await this.cloud.saveVersion(this.label()).catch(() => undefined);
    this.label.set('');
    void this.loadVersions();
  }

  async restore(v: VersionSummary): Promise<void> {
    if (!confirm(`Restore version ${v.version_number}? Your current state is kept as a version first.`)) return;
    await this.cloud.restoreVersion(v.id).catch(() => undefined);
    void this.loadVersions();
  }

  async resolve(keepMine: boolean): Promise<void> {
    await this.cloud.resolveConflict(keepMine).catch(() => undefined);
    void this.loadVersions();
  }

  private async loadVersions(): Promise<void> {
    this.versionsError.set(null);
    try {
      this.versions.set(await this.cloud.listVersions());
    } catch (err) {
      this.versionsError.set(toBackendError(err).message);
    }
  }

  @HostListener('document:pointerdown', ['$event'])
  onDocPointer(e: PointerEvent): void {
    if (this.panel() !== 'none' && !this.host.nativeElement.contains(e.target as Node)) this.panel.set('none');
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.panel.set('none');
  }
}
