import { Component } from '@angular/core';
import { developmentPages } from '@app/development.routes';

@Component({
  selector: 'app-dev-page-links',
  templateUrl: './dev-page-links.component.html',
  styleUrl: './dev-page-links.component.scss',
})
export class DevPageLinksComponent {
  protected readonly pages = developmentPages;
}
