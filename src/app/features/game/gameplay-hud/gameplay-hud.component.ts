import { Component, inject } from '@angular/core';
import { environment } from '@environments/environment';
import { GameRuntimeService } from '../game-runtime.service';
import { PlaceableToolbarComponent } from '../placeable-toolbar/placeable-toolbar.component';

@Component({
  selector: 'app-gameplay-hud',
  imports: [PlaceableToolbarComponent],
  templateUrl: './gameplay-hud.component.html',
  styleUrl: './gameplay-hud.component.scss',
})
export class GameplayHudComponent {
  protected readonly runtime = inject(GameRuntimeService);
  protected readonly developer = !!environment.dev;
}
