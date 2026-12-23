import type { Routes } from '@angular/router';
import type { DevelopmentPage } from './development-page';

/** Listed on the main menu. Add an entry with every new route below. */
export const developmentPages: readonly DevelopmentPage[] = [
  { path: 'dev/ui', label: 'UI previews' },
  { path: 'dev/saves', label: 'Save inspector' },
  { path: 'dev/balance', label: 'Balancing tool' },
];

export const developmentRoutes: Routes = [
  {
    path: 'dev/ui',
    loadChildren: () =>
      import('./features/ui-preview/ui-preview.routes').then((m) => m.previewRoutes),
  },
  {
    path: 'dev/saves',
    title: 'Save inspector | Scrapworks',
    loadComponent: () =>
      import('./features/save-inspector/save-inspector-page/save-inspector-page.component').then(
        (m) => m.SaveInspectorPageComponent,
      ),
  },
  {
    path: 'dev/balance',
    title: 'Balancing tool | Scrapworks',
    loadComponent: () =>
      import('./features/balance-tool/balance-page/balance-page.component').then(
        (m) => m.BalancePageComponent,
      ),
  },
];
