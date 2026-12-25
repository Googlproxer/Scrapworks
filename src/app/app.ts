import { Component, inject, signal } from '@angular/core';
import { NavigationError, Router, RouterOutlet } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { LoadingIndicatorComponent } from './shared/loading/loading-indicator/loading-indicator.component';
import { LoadingScreenComponent } from './shared/loading/loading-screen/loading-screen.component';
import { MISSING_FILE_RELOAD } from './shared/loading/missing-file-reload';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, LoadingIndicatorComponent, LoadingScreenComponent],
  templateUrl: './app.html',
  styleUrls: ['./app.scss'],
})
export class App {
  public readonly routeActivated = signal(false);
  public readonly startupFailed = signal(false);

  public constructor() {
    const reloadForMissingFile = inject(MISSING_FILE_RELOAD);
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (!(event instanceof NavigationError)) return;
        if (!this.routeActivated() && reloadForMissingFile(event.error)) return;
        this.startupFailed.set(true);
      });
  }
}
