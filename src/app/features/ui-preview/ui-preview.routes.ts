import type { Routes } from '@angular/router';
import { PREVIEW_SURFACES } from './ui-preview.fixtures';
import { UiPreviewPageComponent } from './ui-preview-page/ui-preview-page.component';

export const previewRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'hud' },
  ...PREVIEW_SURFACES.map((surface) => ({
    path: surface.id,
    title: `${surface.label} preview | Scrapworks`,
    component: UiPreviewPageComponent,
  })),
  { path: '**', redirectTo: 'hud' },
];
