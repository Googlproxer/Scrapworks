import { Routes } from '@angular/router';
import { developmentRoutes } from './development.routes';

export const routes: Routes = [
  ...developmentRoutes,
  { path: '3d', redirectTo: '', pathMatch: 'full' },
  {
    path: '',
    loadComponent: () =>
      import('./features/game/game-page/game-page.component').then((p) => p.GamePageComponent),
  },
];
