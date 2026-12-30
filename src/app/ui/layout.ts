export type PanelId = 'properties' | 'inspector' | 'layers' | 'history' | 'assets';
export type DockSide = 'left' | 'right';

export interface PanelState {
  id: PanelId;
  dock: DockSide;
  open: boolean;
  collapsed: boolean;
  /** Share of the dock's height among expanded panels. */
  weight: number;
}

export interface Layout {
  panels: PanelState[];
  width: Record<DockSide, number>;
  theme: 'dark' | 'light';
}

export const PANEL_META: Record<PanelId, { title: string; icon: string }> = {
  properties: { title: 'Properties', icon: 'sliders' },
  inspector: { title: 'Inspector', icon: 'info' },
  layers: { title: 'Layers', icon: 'layers' },
  history: { title: 'History', icon: 'history' },
  assets: { title: 'Assets', icon: 'assets' },
};

export const DOCK_MIN = 220;
export const DOCK_MAX = 520;
const KEY = 'image-editor.layout.v1';

export function defaultLayout(): Layout {
  return {
    panels: [
      { id: 'assets', dock: 'left', open: true, collapsed: false, weight: 2 },
      { id: 'history', dock: 'left', open: true, collapsed: false, weight: 1 },
      { id: 'properties', dock: 'right', open: true, collapsed: false, weight: 3 },
      { id: 'inspector', dock: 'right', open: true, collapsed: true, weight: 1.5 },
      { id: 'layers', dock: 'right', open: true, collapsed: false, weight: 2 },
    ],
    width: { left: 260, right: 300 },
    theme: 'dark',
  };
}

export function loadLayout(): Layout {
  const def = defaultLayout();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return def;
    const saved = JSON.parse(raw) as Partial<Layout>;
    const panels = def.panels.map(p => {
      const s = saved.panels?.find(x => x.id === p.id);
      return s ? { ...p, ...s } : p;
    });
    if (saved.panels) {
      const order = saved.panels.map(p => p.id);
      panels.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    }
    return {
      panels,
      width: { ...def.width, ...saved.width },
      theme: saved.theme === 'light' ? 'light' : 'dark',
    };
  } catch {
    return def;
  }
}

export function saveLayout(l: Layout) {
  try {
    localStorage.setItem(KEY, JSON.stringify(l));
  } catch {
    /* storage full or disabled: layout just won't persist */
  }
}
