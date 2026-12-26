import {
  afterRenderEffect,
  computed,
  AfterViewInit,
  Component,
  ElementRef,
  inject,
  OnDestroy,
  viewChild,
} from '@angular/core';
import { ControllerFocusComponent } from '@app/features/ui/controller-focus/controller-focus.component';
import { ControlsComponent } from '@app/features/controls/controls/controls.component';
import { GraphicsSettingsComponent } from '@app/features/graphics/graphics-settings/graphics-settings.component';
import { ErrorReportComponent } from '@app/features/privacy/error-report/error-report.component';
import { PrivacyBannerComponent } from '@app/features/privacy/privacy-banner/privacy-banner.component';
import { PrivacySettingsComponent } from '@app/features/privacy/privacy-settings/privacy-settings.component';
import { UiInputAdapterService } from '@app/features/ui/ui-input-adapter.service';
import { UiService } from '@app/features/ui/ui.service';
import { environment } from '@environments/environment';
import { IndexedDbSaveRepository } from '../../../../persistence/indexeddb-save-repository';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';
import { LoadingIndicatorComponent } from '../../../shared/loading/loading-indicator/loading-indicator.component';
import { LoadingScreenComponent } from '../../../shared/loading/loading-screen/loading-screen.component';
import { MenuLogoComponent } from '../../../shared/loading/menu-logo/menu-logo.component';
import { GAMEPLAY_SAVE_REPOSITORY, GameplaySaveService } from '../../save/gameplay-save.service';
import { GameplaySavesComponent } from '../../save/gameplay-saves/gameplay-saves.component';
import { SaveCompatibilityBadgeComponent } from '../../save/save-compatibility-badge/save-compatibility-badge.component';
import { NotificationStackComponent } from '../../ui/notification-stack/notification-stack.component';
import { DebugDrawPanelComponent } from '../debug-draw-panel/debug-draw-panel.component';
import { DevPageLinksComponent } from '../dev-page-links/dev-page-links.component';
import { FieldKitComponent } from '../field-kit/field-kit.component';
import { GameRuntimeService } from '../game-runtime.service';
import { FactoryProblemsService } from '../factory-problems/factory-problems.service';
import { GameUpdateService } from '../game-update/game-update.service';
import { PlayAnalyticsService } from '../play-analytics/play-analytics.service';
import { GameplayHudComponent } from '../gameplay-hud/gameplay-hud.component';

@Component({
  imports: [
    MenuLogoComponent,
    GameplaySavesComponent,
    SaveCompatibilityBadgeComponent,
    DebugDrawPanelComponent,
    DevPageLinksComponent,
    FieldKitComponent,
    GameplayHudComponent,
    ControllerFocusComponent,
    NotificationStackComponent,
    PrivacyBannerComponent,
    ErrorReportComponent,
    LoadingIndicatorComponent,
    LoadingScreenComponent,
  ],
  selector: 'app-game-page',
  styleUrl: './game-page.component.scss',
  templateUrl: './game-page.component.html',
  providers: [
    GameRuntimeService,
    FactoryProblemsService,
    PlayAnalyticsService,
    UiService,
    UiInputAdapterService,
    GameplaySaveService,
    GameUpdateService,
    { provide: GAMEPLAY_SAVE_REPOSITORY, useFactory: () => new IndexedDbSaveRepository() },
  ],
})
export class GamePageComponent implements AfterViewInit, OnDestroy {
  private readonly rendererHost = viewChild.required<ElementRef<HTMLElement>>('rendererHost');
  public readonly gameRuntimeService = inject(GameRuntimeService);
  private readonly uiService = inject(UiService);
  public readonly inputAdapter = inject(UiInputAdapterService);
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  public readonly developer = !!environment.dev;
  public readonly saves = inject(GameplaySaveService);
  protected readonly analytics = inject(AnalyticsService);
  private readonly update = inject(GameUpdateService);
  /** What the loading screen says, or null while the page can be used. */
  protected readonly loading = computed(
    () => this.gameRuntimeService.loading() ?? this.update.progress(),
  );
  protected readonly busy = computed(() => this.loading() !== null);
  private wasBusy = false;

  public constructor() {
    // Nothing on the page shows it, so it has to be started here.
    inject(PlayAnalyticsService);
    afterRenderEffect(() => {
      const busy = this.busy();
      if (this.gameRuntimeService.errorMessage()) {
        this.element.nativeElement.querySelector<HTMLButtonElement>('[data-retry]')?.focus();
      } else if (busy) {
        this.element.nativeElement
          .querySelector<HTMLElement>('[data-loading-focus]')
          ?.focus({ preventScroll: true });
      } else if (this.wasBusy && this.gameRuntimeService.isReady()) {
        // A save made while crafting opens with the crafting panel, which must not be left.
        if (this.gameRuntimeService.fieldKitOpen())
          this.element.nativeElement.querySelector<HTMLElement>('[data-kit-heading]')?.focus();
        else if (this.gameRuntimeService.currentSceneKey() === 'Game')
          this.gameRuntimeService.focusViewport();
        else
          this.element.nativeElement
            .querySelector<HTMLButtonElement>('[data-play]')
            ?.focus({ preventScroll: true });
      }
      this.wasBusy = busy;
    });
  }

  public ngAfterViewInit() {
    this.gameRuntimeService.mount(this.rendererHost().nativeElement);
    this.inputAdapter.attach(this.element.nativeElement);
  }

  public ngOnDestroy() {
    this.gameRuntimeService.unmount();
  }

  public startGame() {
    if (this.saves.busy()) return;
    void this.saves.newGame();
  }

  public openControls(): void {
    this.uiService.openUIDialog('controls', ControlsComponent, {
      ariaLabelledBy: 'controls-title',
    });
  }

  public openGraphics(): void {
    this.uiService.openUIDialog('graphics', GraphicsSettingsComponent, {
      ariaLabel: 'Graphics',
    });
  }

  /** The banner disappears with the button that had focus. */
  protected focusMenu(): void {
    this.element.nativeElement
      .querySelector<HTMLButtonElement>('[data-play]')
      ?.focus({ preventScroll: true });
  }

  protected openPrivacy(): void {
    this.uiService.openUIDialog('privacy', PrivacySettingsComponent, {
      ariaLabelledBy: 'privacy-title',
      autoFocus: '#privacy-title',
    });
  }

  public openDevTools(): void {
    if (this.gameRuntimeService.isReady() && !this.saves.busy()) this.uiService.openDevTools();
  }
}
