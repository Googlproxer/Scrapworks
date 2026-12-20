import { Component, computed, input } from '@angular/core';
import { NgOptimizedImage } from '@angular/common';
import { ITEM_SPRITES } from './item-sprites';

@Component({
  imports: [NgOptimizedImage],
  selector: 'app-item-sprite',
  styleUrl: './item-sprite.scss',
  templateUrl: './item-sprite.html',
  host: { '[style.--sw-item-size]': "size() + 'px'" },
})
export class ItemSprite {
  public readonly item = input.required<string>();
  public readonly size = input(40);
  public readonly alt = input('');
  public readonly source = computed(() => {
    const id = this.item() === 'minifab' ? 'mini-fabricator' : this.item();
    return ITEM_SPRITES.has(id) ? 'assets/ui/items/' + id + '.png' : null;
  });
}
