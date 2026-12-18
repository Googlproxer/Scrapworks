import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  model,
  OnInit,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { FieldKitComponent, type FieldKitTab } from '../../game/field-kit/field-kit.component';
import { GameRuntimeService } from '../../game/game-runtime.service';
import { GameplayHudComponent } from '../../game/gameplay-hud/gameplay-hud.component';
import { NotificationStackComponent } from '../../ui/notification-stack/notification-stack.component';
import { UiDialogRegistry } from '../../ui/ui-dialog-registry';
import { UiService } from '../../ui/ui.service';
import {
  createPreviewFixture,
  PREVIEW_SURFACES,
  type PreviewFixtureId,
  type PreviewSurface,
} from '../ui-preview.fixtures';
import { UiPreviewRuntime } from '../ui-preview-runtime';
import { FactoryProblemsService } from '../../game/factory-problems/factory-problems.service';

@Component({
  selector: 'app-ui-preview-stage',
  imports: [RouterLink, FieldKitComponent, GameplayHudComponent, NotificationStackComponent],
  providers: [
    UiPreviewRuntime,
    UiService,
    UiDialogRegistry,
    { provide: GameRuntimeService, useExisting: UiPreviewRuntime },
    FactoryProblemsService,
  ],
  host: { class: 'sw-ui' },
  templateUrl: './ui-preview-stage.component.html',
  styleUrl: './ui-preview-stage.component.scss',
})
export class UiPreviewStageComponent implements OnInit {
  public readonly surface = input.required<PreviewSurface>();
  public readonly fixture = input.required<PreviewFixtureId>();
  public readonly tab = model<FieldKitTab>('inventory');
  protected readonly runtime = inject(UiPreviewRuntime);
  protected readonly surfaces = PREVIEW_SURFACES;
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  public ngOnInit(): void {
    this.runtime.initialize(
      createPreviewFixture(this.fixture()),
      this.surface().id === 'field-kit',
      () => {
        if (this.destroyRef.destroyed) return;
        afterNextRender(
          () => {
            const target =
              this.surface().id === 'inspection'
                ? '[data-preview-reopen]'
                : '.opening-guide button';
            this.element.nativeElement
              .querySelector<HTMLElement>(target)
              ?.focus({ preventScroll: true });
          },
          { injector: this.injector },
        );
      },
    );
  }

  protected queryFor(surface: PreviewSurface): { fixture: PreviewFixtureId; tab?: FieldKitTab } {
    const fixture = this.fixture();
    return {
      fixture: surface.fixtures.some((candidate) => candidate.id === fixture)
        ? fixture
        : surface.fixtures[0].id,
      tab: surface.id === 'field-kit' ? this.tab() : undefined,
    };
  }
}
