import type { Routes } from '@angular/router';

export const developmentRoutes: Routes = [
  {
    path: 'dev/ui',
    loadChildren: () =>
      import('./features/ui-preview/ui-preview.routes').then((m) => m.previewRoutes),
  },
];
