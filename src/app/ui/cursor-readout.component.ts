import { ChangeDetectionStrategy, Component, Signal, input } from '@angular/core';

/**
 * Pointer coordinates in the status bar. It receives the signal itself (not its value), so only
 * this small view is refreshed on every pointer move and the editor's template is not re-checked.
 */
@Component({
  selector: 'app-cursor-readout',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@let c = pos()();
    @if (c) { <span class="mono">X {{ c.x }} Y {{ c.y }}</span> }`,
  styles: `:host { display: contents; } .mono { font-variant-numeric: tabular-nums; }`,
})
export class CursorReadoutComponent {
  readonly pos = input.required<Signal<{ x: number; y: number } | null>>();
}
