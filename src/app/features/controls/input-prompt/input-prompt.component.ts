import { Component, input } from '@angular/core';
import type { InputName } from '../binding-labels.service';
import { InputIconComponent } from '../input-icon/input-icon.component';

/**
 * Shows which inputs trigger an action: icons for a controller, names for keys. Assistive
 * technology always gets the names.
 */
@Component({
  selector: 'app-input-prompt',
  imports: [InputIconComponent],
  templateUrl: './input-prompt.component.html',
  styleUrl: './input-prompt.component.scss',
})
export class InputPromptComponent {
  public readonly inputs = input.required<readonly InputName[]>();
}
