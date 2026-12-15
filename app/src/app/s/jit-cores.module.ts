// S-PLANE: JIT Compute Cores (luacore / rcore / gpucore) + Live Telemetry Gauges
import { Component, computed, effect, signal, viewChild } from '@angular/core';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell, unpackShitCell } from '../o/shit-pack.util';

export interface ActiveCore {
  readonly coreId: string;
  readonly engine: 'lua' | 'r' | 'js' | 'gpu';
  readonly banner: string;
}

export interface CtlTelemetry {
  readonly seq: number;
  readonly coreId: string;
  readonly engine: string;
  readonly sig: 'CONTINUE' | 'THROTTLE' | 'HALT';
  readonly flag: string;
  readonly dtUs: number;
  readonly memKb: number;
  readonly ratio: number;
  readonly step: number;
  readonly output: string;
}

@Component({
  selector: 'app-jit-cores-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <app-aimcp-skeleton #skel capability="jit_cores" stage="S2_BESPOKE">
      <div class="flex flex-col gap-4">
        <!-- Spool Rack & Active Core Selector -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-3">
          <div class="flex flex-wrap items-center gap-2">
            <input
              type="text"
              class="w-44 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="spoolLabel()"
              (input)="spoolLabel.set($any($event.target).value)"
              placeholder="label (e.g. rf-math)"
              aria-label="Core Pool Label"
            />
            <button
              type="button"
              class="px-3 py-1.5 rounded bg-[#181C27] border border-[#38BDF8]/40 text-[#38BDF8] hover:border-[#38BDF8] text-xs font-medium cursor-pointer"
              (click)="spoolCore('lua')"
            >
              + Spool LuaCore
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded bg-[#181C27] border border-[#C084FC]/40 text-[#C084FC] hover:border-[#C084FC] text-xs font-medium cursor-pointer"
              (click)="spoolCore('r')"
            >
              + Spool RCore
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded bg-[#181C27] border border-[#34D399]/40 text-[#34D399] hover:border-[#34D399] text-xs font-medium cursor-pointer"
              (click)="spoolCore('js')"
            >
              + Spool JSCore
            </button>
            <button
              type="button"
              class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-medium cursor-pointer"
              (click)="runDiag()"
            >
              Run Diag
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-2 min-h-[1.75rem]" role="tablist" aria-label="Spooled JIT Cores">
            @for (c of activeCores(); track c.coreId) {
              <div
                class="inline-flex items-center rounded border text-xs font-mono overflow-hidden"
                [class]="selectedCoreId() === c.coreId
                  ? 'bg-[#261B14] border-[#E5984B]'
                  : 'bg-[#12151E] border-[#262C3B]'"
              >
                <button
                  type="button"
                  class="px-2.5 py-1 flex items-center gap-1.5 text-[#ECEEF2] cursor-pointer"
                  (click)="selectedCoreId.set(c.coreId)"
                >
                  <span class="text-[#E5984B] font-semibold">{{ c.engine.toUpperCase() }}</span>
                  <span>{{ c.coreId }}</span>
                </button>
                <button
                  type="button"
                  class="px-2 py-1 border-l border-[#262C3B] text-[#FB7185] hover:bg-[#1F1419] cursor-pointer"
                  title="Terminate core"
                  (click)="killCore(c.coreId)"
                >
                  &times;
                </button>
              </div>
            } @empty {
              <span class="text-xs text-[#8F98AA]">No active cores spooled. Spool LuaCore or RCore to bind an execution target.</span>
            }
          </div>
        </div>

        <!-- Live Telemetry Gauges -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-2">
            <div class="flex items-center justify-between">
              <span class="text-xs text-[#8F98AA]">Execution Latency (dt_us)</span>
              <span class="text-sm font-mono font-semibold text-[#ECEEF2] tabular-nums">{{ latestCtl().dtUs.toFixed(1) }} &mu;s</span>
            </div>
            <div class="h-1.5 rounded bg-[#181C27] overflow-hidden">
              <div
                class="h-full transition-all duration-150"
                [class]="dtPercent() > 95 ? 'bg-[#FB7185]' : dtPercent() > 70 ? 'bg-[#F59E0B]' : 'bg-[#34D399]'"
                [style.width.%]="dtPercent()"
              ></div>
            </div>
            <div class="flex items-center justify-between text-xs font-mono text-[#8F98AA] tabular-nums">
              <span>Ceiling: 25,000 &mu;s</span>
              <span>Step #{{ latestCtl().step }}</span>
            </div>
          </div>

          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-2">
            <div class="flex items-center justify-between">
              <span class="text-xs text-[#8F98AA]">Heap Delta (mem_kb)</span>
              <span class="text-sm font-mono font-semibold text-[#ECEEF2] tabular-nums">{{ latestCtl().memKb.toFixed(2) }} KB</span>
            </div>
            <div class="h-1.5 rounded bg-[#181C27] overflow-hidden">
              <div
                class="h-full transition-all duration-150"
                [class]="memPercent() > 95 ? 'bg-[#FB7185]' : memPercent() > 70 ? 'bg-[#F59E0B]' : 'bg-[#34D399]'"
                [style.width.%]="memPercent()"
              ></div>
            </div>
            <div class="flex items-center justify-between text-xs font-mono text-[#8F98AA] tabular-nums">
              <span>Ceiling: 2,048 KB</span>
              <span>Core: {{ latestCtl().coreId || 'none' }}</span>
            </div>
          </div>

          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-2">
            <div class="flex items-center justify-between">
              <span class="text-xs text-[#8F98AA]">Wire Density Ratio</span>
              <span class="text-sm font-mono font-semibold text-[#ECEEF2] tabular-nums">{{ latestCtl().ratio.toFixed(2) }}x</span>
            </div>
            <div class="h-1.5 rounded bg-[#181C27] overflow-hidden">
              <div class="h-full bg-[#38BDF8] transition-all duration-150" [style.width.%]="ratioPercent()"></div>
            </div>
            <div class="flex items-center justify-between text-xs font-mono text-[#8F98AA] tabular-nums">
              <span>Target: &ge; 4.00x</span>
              <span
                class="font-semibold"
                [class]="latestCtl().sig === 'HALT'
                  ? 'text-[#FB7185]'
                  : latestCtl().sig === 'THROTTLE'
                    ? 'text-[#F59E0B]'
                    : 'text-[#34D399]'"
              >
                {{ latestCtl().sig }} · {{ latestCtl().flag }}
              </span>
            </div>
          </div>
        </div>

        <!-- Code Injection & Evaluation Pad -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              class="w-48 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="intentTag()"
              (input)="intentTag.set($any($event.target).value)"
              placeholder="intent_tag"
              aria-label="Intent Scope Tag"
            />
            <div class="flex flex-wrap items-center gap-2">
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs cursor-pointer"
                (click)="loadPreset()"
              >
                Load Preset
              </button>
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-[#181C27] border border-[#E5984B]/50 text-[#E5984B] hover:border-[#E5984B] text-xs font-medium disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                [disabled]="!selectedCoreId()"
                (click)="injectCode()"
              >
                Inject
              </button>
              <button
                type="button"
                class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] text-xs font-semibold hover:brightness-110 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                [disabled]="!selectedCoreId()"
                (click)="execCode()"
              >
                Exec
              </button>
            </div>
          </div>

          <textarea
            class="w-full bg-[#12151E] border border-[#262C3B] rounded px-3 py-2 text-xs font-mono text-[#38BDF8] resize-y"
            rows="3"
            [value]="codeBuffer()"
            (input)="codeBuffer.set($any($event.target).value)"
            placeholder="LuaJIT, JS or R expression / definition (exec and inject need an armed preflight gate)"
            aria-label="LuaJIT or R Code Pad"
          ></textarea>

          <div class="bg-[#12151E] border border-[#262C3B] rounded px-3 py-2 text-xs font-mono flex items-center gap-2">
            <span class="text-[#8F98AA] font-semibold">Output:</span>
            <code class="text-[#34D399] break-all">{{ latestCtl().output || 'nil' }}</code>
          </div>
        </div>
      </div>
    </app-aimcp-skeleton>
  `,
})
export class JitCoresModuleComponent {
  readonly skel = viewChild.required<AimcpSkeletonComponent>('skel');

  readonly spoolLabel = signal<string>('rf-math');
  readonly activeCores = signal<readonly ActiveCore[]>([]);
  readonly selectedCoreId = signal<string>('');

  readonly intentTag = signal<string>('octave_shift');
  readonly codeBuffer = signal<string>('function shift40(hz) return hz * (2^40) / 1e12 end');

  readonly latestCtl = signal<CtlTelemetry>({
    seq: 0,
    coreId: '',
    engine: '',
    sig: 'CONTINUE',
    flag: 'IDLE',
    dtUs: 0,
    memKb: 0,
    ratio: 0,
    step: 0,
    output: 'spool a core, arm the preflight gate, then exec',
  });

  readonly dtPercent = computed(() => Math.min(100, (this.latestCtl().dtUs / 25000) * 100));
  readonly memPercent = computed(() => Math.min(100, (this.latestCtl().memKb / 2048) * 100));
  readonly ratioPercent = computed(() => Math.min(100, (this.latestCtl().ratio / 8.0) * 100));

  constructor() {
    effect(() => {
      const raw = this.skel().store.rawWireText();
      if (!raw) return;

      for (const row of raw.split('\u00a4')) {
        if (!row || row.startsWith('$') || row === '!') continue;
        const cells = row.split('#');

        if (cells[0] === 'spooled' && cells.length >= 4) {
          const coreId = cells[1];
          const eng = (cells[2] as ActiveCore['engine']) || 'lua';
          const banner = cells.slice(3).join('#');
          this.activeCores.update((list) =>
            list.some((c) => c.coreId === coreId) ? list : [...list, { coreId, engine: eng, banner }]
          );
          this.selectedCoreId.set(coreId);
        } else if (cells[0] === 'killed' && cells.length >= 2) {
          const deadId = cells[1];
          this.activeCores.update((list) => list.filter((c) => c.coreId !== deadId));
          if (this.selectedCoreId() === deadId) {
            this.selectedCoreId.set(this.activeCores()[0]?.coreId ?? '');
          }
        } else if (cells[0].startsWith('seq=')) {
          this.parseCtlTelemetryRow(cells);
        } else if (cells[0] === 'ctl' && (cells[2] === 'HALT' || cells[2] === 'ERR' || cells[2] === 'REJECT')) {
          // Gate refusals, missing engines and dead cores: show them where the result would be.
          const verb = cells[4] ?? cells[3] ?? '';
          if (!['spool', 'inject', 'exec', 'diag', 'kill'].some((v) => row.includes(v)) && cells[3] !== 'ENGINE_UNAVAILABLE' && cells[3] !== 'NO_SUCH_CORE') continue;
          this.latestCtl.update((prev) => ({ ...prev, sig: 'HALT', flag: cells[3] ?? cells[2], output: unpackShitCell(cells.slice(3).join(' ')) || verb }));
        }
      }
    });
  }

  private parseCtlTelemetryRow(cells: string[]): void {
    let seq = 0,
      coreId = '',
      engine = '',
      flag = 'NOMINAL',
      output = '';
    let sig: 'CONTINUE' | 'THROTTLE' | 'HALT' = 'CONTINUE';
    let dtUs = 0,
      memKb = 0,
      ratio = 0,
      step = 0;

    for (let i = 0; i < cells.length - 1; i++) {
      const kv = cells[i];
      if (kv.startsWith('seq=')) seq = Number(kv.slice(4)) || 0;
      else if (kv.startsWith('core=')) coreId = kv.slice(5);
      else if (kv.startsWith('eng=')) engine = kv.slice(4);
      else if (kv.startsWith('sig=')) {
        const s = kv.slice(4);
        if (s === 'THROTTLE' || s === 'HALT' || s === 'CONTINUE') sig = s;
      } else if (kv.startsWith('flag=')) flag = kv.slice(5);
      else if (kv.startsWith('dt_us=')) dtUs = Number(kv.slice(6)) || 0;
      else if (kv.startsWith('mem_kb=')) memKb = Number(kv.slice(7)) || 0;
      else if (kv.startsWith('ratio=')) ratio = Number(kv.slice(6)) || 0;
      else if (kv.startsWith('step=')) step = Number(kv.slice(5)) || 0;
    }

    if (cells.length >= 2) {
      output = unpackShitCell(cells[cells.length - 1]);
    }

    this.latestCtl.set({ seq, coreId, engine, sig, flag, dtUs, memKb, ratio, step, output });
  }

  spoolCore(engine: 'lua' | 'r' | 'js'): void {
    const lbl = packShitCell(this.spoolLabel().trim() || engine);
    this.skel().dispatchVerb('spool', `${engine}#${lbl}`);
  }

  killCore(coreId: string): void {
    this.skel().dispatchVerb('kill', coreId);
  }

  injectCode(): void {
    const cid = this.selectedCoreId();
    if (!cid) return;
    const intent = packShitCell(this.intentTag().trim() || 'inject');
    const code = packShitCell(this.codeBuffer());
    this.skel().dispatchVerb('inject', `${cid}#${intent}#${code}`);
  }

  execCode(): void {
    const cid = this.selectedCoreId();
    if (!cid) return;
    const intent = packShitCell(this.intentTag().trim() || 'exec');
    const expr = packShitCell(this.codeBuffer());
    this.skel().dispatchVerb('exec', `${cid}#${intent}#${expr}`);
  }

  runDiag(): void {
    // Diag lists every core; the intent tag names a computation, not a core filter.
    this.skel().dispatchVerb('diag', '');
  }

  loadPreset(): void {
    const active = this.activeCores().find((c) => c.coreId === this.selectedCoreId());
    if (active?.engine === 'r') {
      this.intentTag.set('lm_slope');
      this.codeBuffer.set('coef(lm(c(2.1,3.9,6.2,8.0,10.1)~c(1:5)))[[2]]');
    } else if (active?.engine === 'js') {
      this.intentTag.set('octave_shift');
      this.codeBuffer.set('`A4=${(440 * 2 ** 40 / 1e12).toFixed(3)}_THz`');
    } else {
      this.intentTag.set('octave_shift');
      this.codeBuffer.set('return string.format("A4=%.3f_THz", 440 * (2^40) / 1e12)');
    }
  }
}
