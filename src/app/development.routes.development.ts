import type { Routes } from '@angular/router';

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
];
