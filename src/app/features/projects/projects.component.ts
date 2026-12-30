import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { ProjectRepository, ProjectSummary } from '../../core/projects/project.repository';
import { StorageService } from '../../core/storage/storage.service';
import { toBackendError } from '../../core/supabase/backend-error';
import { CloudSyncService } from '../../cloud/cloud-sync.service';
import { timeAgo } from '../../shared/time-ago';

type Tab = 'active' | 'trash';

@Component({
  selector: 'app-projects',
  imports: [RouterLink],
  templateUrl: './projects.component.html',
  styleUrl: './projects.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectsComponent {
  private readonly auth = inject(AuthService);
  private readonly repo = inject(ProjectRepository);
  private readonly storage = inject(StorageService);
  private readonly cloud = inject(CloudSyncService);
  private readonly router = inject(Router);
  private readonly fileInput = viewChild.required<ElementRef<HTMLInputElement>>('file');

  readonly tab = signal<Tab>('active');
  readonly projects = signal<ProjectSummary[]>([]);
  readonly thumbs = signal<Map<string, string>>(new Map());
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly busyId = signal<string | null>(null);
  readonly query = signal('');

  readonly email = computed(() => this.auth.user()?.email ?? 'Signed in');
  readonly userId = this.auth.userId;
  readonly visible = computed(() => {
    const q = this.query().trim().toLowerCase();
    return q ? this.projects().filter(p => p.title.toLowerCase().includes(q)) : this.projects();
  });

  readonly timeAgo = timeAgo;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const list = await this.repo.list({ trash: this.tab() === 'trash' });
      this.projects.set(list);
      const paths = list.map(p => p.thumbnail_path).filter((p): p is string => !!p);
      this.thumbs.set(await this.storage.signedUrls(paths, 3600).catch(() => new Map<string, string>()));
    } catch (err) {
      this.error.set(toBackendError(err).message);
    } finally {
      this.loading.set(false);
    }
  }

  setTab(tab: Tab): void {
    if (tab === this.tab()) return;
    this.tab.set(tab);
    this.projects.set([]);
    void this.load();
  }

  thumb(p: ProjectSummary): string | null {
    return p.thumbnail_path ? this.thumbs().get(p.thumbnail_path) ?? null : null;
  }

  open(p: ProjectSummary): void {
    if (this.tab() === 'trash') return;
    void this.router.navigate(['/editor'], { queryParams: { project: p.id } });
  }

  newProject(): void {
    this.fileInput().nativeElement.click();
  }

  onFile(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.error.set('Please choose an image file.');
      return;
    }
    this.cloud.queueImport(file);
    void this.router.navigate(['/editor']);
  }

  async rename(p: ProjectSummary, e: Event): Promise<void> {
    e.stopPropagation();
    const title = prompt('Rename project', p.title)?.trim();
    if (!title || title === p.title) return;
    await this.act(p, async () => {
      await this.repo.rename(p.id, title.slice(0, 120));
      this.projects.update(list => list.map(x => (x.id === p.id ? { ...x, title } : x)));
    });
  }

  async trash(p: ProjectSummary, e: Event): Promise<void> {
    e.stopPropagation();
    await this.act(p, async () => {
      await this.repo.moveToTrash(p.id);
      this.drop(p);
    });
  }

  async restore(p: ProjectSummary): Promise<void> {
    await this.act(p, async () => {
      await this.repo.restoreFromTrash(p.id);
      this.drop(p);
    });
  }

  async deleteForever(p: ProjectSummary): Promise<void> {
    if (!confirm(`Delete "${p.title}" permanently? Its images and version history will be removed. This cannot be undone.`)) return;
    await this.act(p, async () => {
      await this.storage.removeAllProjectFiles(p.id);
      await this.repo.deletePermanently(p.id);
      this.drop(p);
    });
  }

  async signOut(): Promise<void> {
    await this.auth.signOut();
    await this.router.navigateByUrl('/login');
  }

  private drop(p: ProjectSummary): void {
    this.projects.update(list => list.filter(x => x.id !== p.id));
  }

  private async act(p: ProjectSummary, fn: () => Promise<void>): Promise<void> {
    this.busyId.set(p.id);
    this.error.set(null);
    try {
      await fn();
    } catch (err) {
      this.error.set(toBackendError(err).message);
    } finally {
      this.busyId.set(null);
    }
  }
}
