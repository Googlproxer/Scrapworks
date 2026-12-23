import { InjectionToken } from '@angular/core';
import { listStoredSaves, readStoredSave } from '../../../persistence/stored-saves';

/** Where the page finds this browser's saves. Tests give it their own. */
export const SAVED_GAME_SOURCE = new InjectionToken('Saved game source', {
  factory: () => ({
    list: () => listStoredSaves(),
    read: (key: string) => readStoredSave(key),
  }),
});
