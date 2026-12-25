import { DialogRef } from '@angular/cdk/dialog';
import { Component, inject } from '@angular/core';
import { ControlsComponent } from '../../controls/controls/controls.component';
import { GraphicsSettingsComponent } from '../../graphics/graphics-settings/graphics-settings.component';
import { GameRuntimeService } from '../../game/game-runtime.service';
import { GameUpdateService } from '../../game/game-update/game-update.service';
import { PrivacySettingsComponent } from '../../privacy/privacy-settings/privacy-settings.component';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';
import { UiService } from '../ui.service';
import { GameplaySavesComponent } from '../../save/gameplay-saves/gameplay-saves.component';

@Component({
  host: { class: 'sw-shell sw-dialog' },
  imports: [GameplaySavesComponent],
  selector: 'app-game-menu',
  templateUrl: './game-menu.component.html',
  styleUrl: './game-menu.component.scss',
})
export class GameMenuComponent {
  private readonly ref = inject(DialogRef);
  private readonly ui = inject(UiService);
  private readonly runtime = inject(GameRuntimeService);
  protected readonly updates = inject(GameUpdateService, { optional: true });
  protected readonly privacyAvailable = inject(AnalyticsService).available;

  public resume(): void {
    this.ref.close();
    if (this.runtime.fieldKitOpen())
      document.querySelector<HTMLElement>('[data-kit-heading]')?.focus();
    else this.runtime.focusViewport();
  }

  public controls(): void {
    this.ui.openUIDialog('controls', ControlsComponent, { ariaLabelledBy: 'controls-title' });
  }

  public mainMenu(): void {
    this.ref.close();
    this.runtime.setScene('MainMenu');
  }

  public graphics(): void {
    this.ui.openUIDialog('graphics', GraphicsSettingsComponent, {
      ariaLabel: 'Graphics',
    });
  }

  protected privacy(): void {
    this.ui.openUIDialog('privacy', PrivacySettingsComponent, {
      ariaLabelledBy: 'privacy-title',
      autoFocus: '#privacy-title',
    });
  }
}
