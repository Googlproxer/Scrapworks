import { DOCUMENT, inject, Service } from '@angular/core';
import { ITEM_SPRITES, itemSpriteUrl } from '../item-sprite/item-sprites';
import { KIT_IMAGES } from './kit-images';

/**
 * Loads UI images before a panel first shows them. It keeps every image for the life of the page:
 * the browser then reuses it at once, where a cached file alone could be checked with the server
 * again or dropped.
 */
@Service()
export class UiImagePreloader {
  private readonly document = inject(DOCUMENT);
  private readonly images = new Map<string, HTMLImageElement>();

  /** Button faces, frames and icons, which the main menu and its dialogs need first. */
  public loadKit(): void {
    for (const url of KIT_IMAGES) this.load(url);
  }

  /** Item pictures for the field kit, toolbar and machine windows. */
  public loadItems(): void {
    for (const id of ITEM_SPRITES) this.load(itemSpriteUrl(id));
  }

  private load(url: string): void {
    if (this.images.has(url)) return;
    const image = this.document.createElement('img');
    // Game files that are needed sooner go first.
    image.fetchPriority = 'low';
    image.src = url;
    this.images.set(url, image);
  }
}
