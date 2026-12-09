// O-PLANE: Immutable Object Contracts, Wire Verbs & Parameter Grid Schema
export type IoModality = 'qwerty' | 'screen' | 'camera' | 'screenshare' | 'phone_dictateur';
export type SurfaceWidgetKind = 'knob' | 'chatbox' | 'toggle' | 'av_feed' | 'dictateur_mic';

export interface ParamCell {
  readonly key: string;
  readonly widget: SurfaceWidgetKind;
  readonly pDomain: string;
  readonly mcpWorker: string;
  readonly value: string | number | boolean;
}

export interface ImmutableGridContract {
  readonly version: '6.9';
  readonly transportUrl: 'ws://127.0.0.1:24102';
  readonly modalities: readonly IoModality[];
  readonly compileGridWire: (cells: readonly ParamCell[]) => string;
}

export const O_CONTRACT: ImmutableGridContract = Object.freeze({
  version: '6.9',
  transportUrl: 'ws://127.0.0.1:24102',
  modalities: Object.freeze(['qwerty', 'screen', 'camera', 'screenshare', 'phone_dictateur'] as const),
  compileGridWire: (cells: readonly ParamCell[]): string => {
    const body = cells
      .map((c) => `${c.key}=${String(c.value).replace(/ /g, '\u00b7')}@${c.mcpWorker}`)
      .join('#');
    return `param_grid#${body}\u00a4`;
  },
});

export type VisualSourceKind = 'camera' | 'screenshare';

export interface VisualBeaconFrame {
  readonly source: VisualSourceKind;
  readonly targetWorker: string;
  readonly sha256Hex: string;
  readonly width: number;
  readonly height: number;
  readonly mime: 'image/jpeg' | 'image/webp';
  readonly base64Data: string;
}

export function compileVisualBeacon(v: VisualBeaconFrame): string {
  return (
    `$#!r#6.9\u00a4` +
    `visual_beacon#src=${v.source}#target=${v.targetWorker}#sha256=${v.sha256Hex}#dim=${v.width}x${v.height}#mime=${v.mime}#b64=${v.base64Data}\u00a4` +
    `!\u00a4`
  );
}

