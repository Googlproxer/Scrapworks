import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { GameRuntimeService } from '../../game/game-runtime.service';
import { UiInputAdapterService } from '../ui-input-adapter.service';
import { ControllerFocusComponent } from './controller-focus.component';

describe('ControllerFocusComponent', () => {
  const controllerFocus = signal<HTMLElement | null>(null);
  let host: HTMLElement;
  let nextFrame: () => void;

  function render() {
    TestBed.configureTestingModule({
      imports: [ControllerFocusComponent],
      providers: [
        { provide: UiInputAdapterService, useValue: { controllerFocus } },
        {
          provide: GameRuntimeService,
          useValue: {
            subscribeActions: (listener: () => void) => {
              nextFrame = listener;
              return () => undefined;
            },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ControllerFocusComponent);
    fixture.detectChanges();
    const frame = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.frame')!;
    return { fixture, frame };
  }

  beforeEach(() => {
    controllerFocus.set(null);
    host = document.createElement('div');
    host.style.cssText =
      'position:fixed;left:20px;top:20px;width:200px;height:100px;overflow:auto;padding:0';
    host.innerHTML =
      '<button style="display:block;width:80px;height:40px;margin:10px">One</button><div style="height:400px"></div>';
    document.body.append(host);
  });

  afterEach(() => host.remove());

  it('surrounds the held control in the top layer and closes when there is none', () => {
    const { fixture, frame } = render();
    expect(frame.matches(':popover-open')).toBe(false);
    const button = host.querySelector('button')!;
    controllerFocus.set(button);
    fixture.detectChanges();
    expect(frame.matches(':popover-open')).toBe(true);
    const rect = button.getBoundingClientRect();
    expect(frame.style.transform).toBe(`translate(${rect.left - 1}px, ${rect.top - 1}px)`);
    expect(frame.style.width).toBe('82px');
    controllerFocus.set(null);
    fixture.detectChanges();
    expect(frame.matches(':popover-open')).toBe(false);
  });

  it('follows scrolling and frames only the part its scroll region shows', () => {
    const { fixture, frame } = render();
    const button = host.querySelector('button')!;
    const { height } = button.getBoundingClientRect();
    controllerFocus.set(button);
    fixture.detectChanges();
    host.scrollTop = 30;
    nextFrame();
    // The button starts 10 px down, so 20 px of it have scrolled away.
    expect(frame.style.height).toBe(`${height - 20 + 2}px`);
    host.scrollTop = 300;
    nextFrame();
    expect(frame.style.visibility).toBe('hidden');
    host.scrollTop = 0;
    nextFrame();
    expect(frame.style.visibility).toBe('visible');
    expect(frame.style.height).toBe(`${height + 2}px`);
  });
});
