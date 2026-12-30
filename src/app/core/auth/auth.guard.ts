import { inject } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { CanActivateFn, Router } from '@angular/router';
import { filter, map, take } from 'rxjs';
import { AuthService } from './auth.service';

/** Waits for the stored session, then lets signed-in users through or sends others to /login. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.available) return router.createUrlTree(['/editor']);
  return toObservable(auth.ready).pipe(
    filter(Boolean),
    take(1),
    map(() => auth.isSignedIn() || router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } })),
  );
};

/** Keeps signed-in users off the login page. */
export const guestGuard: CanActivateFn = route => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (!auth.available) return router.createUrlTree(['/editor']);
  return toObservable(auth.ready).pipe(
    filter(Boolean),
    take(1),
    map(() => !auth.isSignedIn() || router.parseUrl(safeReturnUrl(route.queryParamMap.get('returnUrl')))),
  );
};

/** Only same-app paths, so ?returnUrl= cannot send users to another site. */
export function safeReturnUrl(url: string | null | undefined): string {
  return url && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\') ? url : '/projects';
}
