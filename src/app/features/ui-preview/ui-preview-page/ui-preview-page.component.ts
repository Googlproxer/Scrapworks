import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { FIELD_KIT_TABS, type FieldKitTab } from '../../game/field-kit/field-kit.component';
import { PREVIEW_SURFACES } from '../ui-preview.fixtures';
import { UiPreviewStageComponent } from '../ui-preview-stage/ui-preview-stage.component';

@Component({
  selector: 'app-ui-preview-page',
  imports: [UiPreviewStageComponent],
  templateUrl: './ui-preview-page.component.html',
  styleUrl: './ui-preview-page.component.scss',
})
export class UiPreviewPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly query = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly surface =
    PREVIEW_SURFACES.find((surface) => surface.id === this.route.routeConfig?.path) ??
    PREVIEW_SURFACES[0];
  protected readonly fixture = computed(() => {
    const requested = this.query().get('fixture');
    return (
      this.surface.fixtures.find((fixture) => fixture.id === requested) ?? this.surface.fixtures[0]
    );
  });
  protected readonly tab = computed(() => {
    const requested = this.query().get('tab');
    return FIELD_KIT_TABS.find((tab) => tab === requested) ?? 'inventory';
  });

  protected updateTab(tab: FieldKitTab): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
