import type { EditState } from '../models/editor.models';
import { CLOUD_FORMAT, fingerprint, parseCloudDocument, toCloudDocument } from './cloud-document';

const PID = '6f1c2b1e-9d1a-4f5e-8a77-2f0b3c4d5e6f';

function state(): EditState {
  return {
    src: 'blob:http://localhost/abc', label: 'Open', preset: 'none', rotate: 0, flipH: 1, flipV: 1, scale: 1,
    layers: [{ id: 1, name: 'Text', visible: true, locked: false, opacity: 1, blend: 'source-over', kind: 'text', text: 'hi', x: 1, y: 2, color: '#fff', size: 20 }],
    nextLayerId: 2,
    adjust: {} as EditState['adjust'], pro: {} as EditState['pro'], frame: {} as EditState['frame'],
  };
}

describe('cloud document', () => {
  it('replaces the blob URL with the Storage path and keeps the rest', () => {
    const s = state();
    const doc = toCloudDocument('Photo', `${PID}/orig.png`, s, `${PID}/cur.png`);
    expect(doc.format).toBe(CLOUD_FORMAT);
    expect(doc.state.src).toBe(`${PID}/cur.png`);
    expect(doc.source).toBe(`${PID}/orig.png`);
    expect(doc.state.layers.length).toBe(1);
    expect(JSON.stringify(doc)).not.toContain('blob:');
  });

  it('does not share objects with the live editor state', () => {
    const s = state();
    const doc = toCloudDocument('Photo', `${PID}/o.png`, s, `${PID}/c.png`);
    (s.layers[0] as { text: string }).text = 'changed';
    expect((doc.state.layers[0] as { text: string }).text).toBe('hi');
  });

  it('fingerprint changes when the state changes', () => {
    const a = toCloudDocument('P', `${PID}/o.png`, state(), `${PID}/c.png`);
    const s = state(); s.rotate = 90;
    const b = toCloudDocument('P', `${PID}/o.png`, s, `${PID}/c.png`);
    expect(fingerprint(a)).not.toBe(fingerprint(b));
    expect(fingerprint(a)).toBe(fingerprint(toCloudDocument('P', `${PID}/o.png`, state(), `${PID}/c.png`)));
  });

  it('round-trips through parse', () => {
    const doc = toCloudDocument('P', `${PID}/o.png`, state(), `${PID}/c.png`);
    expect(parseCloudDocument(JSON.parse(JSON.stringify(doc)), PID)).toEqual(doc);
  });

  it('rejects empty, foreign and malformed documents', () => {
    expect(parseCloudDocument({}, PID)).toBeNull();
    expect(parseCloudDocument(null, PID)).toBeNull();
    expect(parseCloudDocument([], PID)).toBeNull();
    const doc = JSON.parse(JSON.stringify(toCloudDocument('P', `${PID}/o.png`, state(), `${PID}/c.png`)));
    expect(parseCloudDocument({ ...doc, version: 2 }, PID)).toBeNull();
    expect(parseCloudDocument({ ...doc, source: 'other-project/o.png' }, PID)).toBeNull();
    expect(parseCloudDocument({ ...doc, source: `${PID}/../x/o.png` }, PID)).toBeNull();
    expect(parseCloudDocument({ ...doc, state: { ...doc.state, layers: 'x' } }, PID)).toBeNull();
  });
});
