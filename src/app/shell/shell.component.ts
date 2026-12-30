import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { CloudSyncService } from '../cloud/cloud-sync.service';
import { isEditorPort } from '../cloud/editor-port';

/** Root component: hosts the routed page and connects the editor to cloud sync. */
@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `<router-outlet (activate)="onActivate($event)" (deactivate)="onDeactivate($event)" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellComponent {
  private readonly cloud = inject(CloudSyncService);
  private readonly router = inject(Router);

  constructor() {
    const sub = this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => this.openFromUrl());
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
  }

  onActivate(component: unknown): void {
    if (isEditorPort(component)) this.cloud.attach(component);
  }

  onDeactivate(component: unknown): void {
    if (isEditorPort(component)) void this.cloud.detach();
  }

  /** /editor?project=<id> opens that cloud project in the editor. */
  private openFromUrl(): void {
    const tree = this.router.parseUrl(this.router.url);
    const id = tree.queryParamMap.get('project');
    const onEditor = tree.root.children['primary']?.segments[0]?.path === 'editor';
    if (!onEditor || !this.cloud.available) return;
    if (id) void this.cloud.openProject(id).catch(() => undefined);
    else void this.cloud.consumeImport().catch(() => undefined);
  }
}
