import { Component, computed, input } from '@angular/core';
import { INPUT_ICON_PATHS, type InputIconId } from './input-icon-paths';

/**
 * A controller button in the colour of the text around it. It is decorative: show or hide the
 * button's name beside it, as `app-input-prompt` does.
 */
@Component({
  selector: 'app-input-icon',
  templateUrl: './input-icon.component.html',
  styleUrl: './input-icon.component.scss',
  host: { 'aria-hidden': 'true', '[attr.data-input-icon]': 'icon()' },
})
export class InputIconComponent {
  public readonly icon = input.required<InputIconId>();
  protected readonly path = computed(() => INPUT_ICON_PATHS[this.icon()]);
}
