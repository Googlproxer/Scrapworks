import { TestBed } from '@angular/core/testing';
import { developmentPages, developmentRoutes } from '@app/development.routes';
import axe from 'axe-core';
import { DevPageLinksComponent } from './dev-page-links.component';

describe('DevPageLinksComponent', () => {
  it('links every development route in a new tab', async () => {
    const fixture = TestBed.createComponent(DevPageLinksComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const links = [...root.querySelectorAll('a')];

    expect(links.map((link) => link.getAttribute('href'))).toEqual(
      developmentRoutes.map((route) => route.path),
    );
    expect(links.map((link) => link.firstChild?.textContent?.trim())).toEqual(
      developmentPages.map((page) => page.label),
    );
    expect(links.every((link) => link.target === '_blank')).toBe(true);
    expect((await axe.run(root)).violations).toEqual([]);
  });
});
