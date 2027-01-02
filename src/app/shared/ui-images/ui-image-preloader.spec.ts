import { TestBed } from '@angular/core/testing';
import { DOCUMENT } from '@angular/core';
import { ITEM_SPRITES, itemSpriteUrl } from '../item-sprite/item-sprites';
import { KIT_IMAGES } from './kit-images';
import { UiImagePreloader } from './ui-image-preloader';

describe('UiImagePreloader', () => {
  function setup() {
    const images: { src: string; fetchPriority: string }[] = [];
    const createElement = vi.fn(() => {
      const image = { src: '', fetchPriority: 'auto' };
      images.push(image);
      return image;
    });
    TestBed.configureTestingModule({
      providers: [
        // Angular's test renderer still needs the real document for everything else.
        {
          provide: DOCUMENT,
          useValue: new Proxy(document, {
            get: (target, key) => {
              if (key === 'createElement') return createElement;
              const value: unknown = Reflect.get(target, key, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          }),
        },
      ],
    });
    return { preloader: TestBed.inject(UiImagePreloader), images };
  }

  it('asks for the kit and the item pictures separately, behind more urgent files', () => {
    const { preloader, images } = setup();
    preloader.loadKit();
    expect(images.map((image) => image.src)).toEqual(KIT_IMAGES);
    images.length = 0;
    preloader.loadItems();
    expect(images.map((image) => image.src)).toEqual([...ITEM_SPRITES].map(itemSpriteUrl));
    expect(images.every((image) => image.fetchPriority === 'low')).toBe(true);
  });

  it('asks for each picture once, however often the renderer restarts', () => {
    const { preloader, images } = setup();
    preloader.loadKit();
    preloader.loadKit();
    expect(images).toHaveLength(KIT_IMAGES.length);
  });
});
