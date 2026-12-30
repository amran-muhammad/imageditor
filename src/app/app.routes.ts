import { inject } from '@angular/core';
import { CanDeactivateFn, Routes } from '@angular/router';
import { CloudSyncService } from './cloud/cloud-sync.service';
import { authGuard, guestGuard } from './core/auth/auth.guard';

/** Leaving the editor closes its images; warn when some exist only in this tab. */
const leaveEditor: CanDeactivateFn<unknown> = (_c, _r, _s, next) => {
  if (next.url.startsWith('/editor')) return true;
  return !inject(CloudSyncService).hasLocalOnlyEdits()
    || confirm('Leave the editor? Images that are not saved to the cloud will be closed and their edits lost.');
};

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'editor' },
  {
    path: 'editor',
    title: 'Easy Image Editor',
    loadComponent: () => import('./app.component').then(m => m.AppComponent),
    canDeactivate: [leaveEditor],
  },
  {
    path: 'login',
    title: 'Sign in · Easy Image Editor',
    canActivate: [guestGuard],
    loadComponent: () => import('./features/auth/login.component').then(m => m.LoginComponent),
  },
  {
    path: 'projects',
    title: 'Projects · Easy Image Editor',
    canActivate: [authGuard],
    loadComponent: () => import('./features/projects/projects.component').then(m => m.ProjectsComponent),
  },
  { path: '**', redirectTo: 'editor' },
];
