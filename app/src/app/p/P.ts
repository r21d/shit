// P-PLANE: Appendable Hardware & Parameter Registry
import { Injectable, computed, signal } from '@angular/core';
import { O_CONTRACT, type IoModality, type ParamCell } from '../o/O';

@Injectable({ providedIn: 'root' })
export class PRegistry {
  readonly availableModalities = signal<readonly IoModality[]>(['qwerty', 'screen']);
  readonly lastProbeStatus = signal<string>('Baseline I/O ready (qwerty, screen)');

  readonly paramGrid = signal<ParamCell[]>([
    { key: 'freq', widget: 'knob', pDomain: 'ax_wire_core', mcpWorker: 'endo_exo', value: 'endo.lab' },
    { key: 'tariff', widget: 'knob', pDomain: 'ax_wire_core', mcpWorker: 'luacore', value: 75 },
    { key: 'cmd_chat', widget: 'chatbox', pDomain: 'ax_wire_core', mcpWorker: 'pwsh-ax', value: '' },
    { key: 'dictate_cmd', widget: 'dictateur_mic', pDomain: 'ax_wire_core', mcpWorker: 'gpucore_B580', value: 'standby' },
  ]);

  readonly compiledGridWire = computed(() => O_CONTRACT.compileGridWire(this.paramGrid()));

  async probeHardware(): Promise<void> {
    const detected = new Set<IoModality>(['qwerty', 'screen']);
    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (devices.some((d) => d.kind === 'videoinput')) detected.add('camera');
        if (devices.some((d) => d.kind === 'audioinput')) detected.add('phone_dictateur');
      } catch {
        // Permission deferred until user activates media feed
      }
      if ('getDisplayMedia' in navigator.mediaDevices) {
        detected.add('screenshare');
      }
    }
    const list = [...detected];
    this.availableModalities.set(list);
    this.lastProbeStatus.set(`Detected ${list.length} I/O modalities: ${list.join(', ')}`);
  }

  appendParam(cell: ParamCell): void {
    this.paramGrid.update((grid) => [...grid.filter((c) => c.key !== cell.key), cell]);
  }

  mutateParam(key: string, value: string | number | boolean): void {
    this.paramGrid.update((grid) =>
      grid.map((c) => (c.key === key ? { ...c, value } : c))
    );
  }

  removeParam(key: string): void {
    this.paramGrid.update((grid) => grid.filter((c) => c.key !== key));
  }
}
