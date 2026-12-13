// S-PLANE: ENDO / EXO Radio Tuner, MTU Guard & Beacon Sync
import { Component, computed, effect, signal, viewChild } from '@angular/core';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell, unpackShitCell } from '../o/shit-pack.util';

export type FreqBand = 'endo.lab' | 'exo.relay' | 'ether.music' | 'silent';
export type ProseGate = 0 | 1 | 2;
export type ComputeBias = 'aot_space_o1' | 'hybrid' | 'jit_time_o1';

export interface ExoBeaconItem {
  readonly seq: number;
  readonly unixTs: number;
  readonly channel: string;
  readonly byteLength: number;
  readonly sha256Hex: string;
}

@Component({
  selector: 'app-endo-exo-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <app-aimcp-skeleton #skel capability="endo_exo_radio" stage="S2_BESPOKE">
      <div class="flex flex-col gap-5">
        <!-- Rotary Knob Rack -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col items-center gap-2.5 select-none">
            <span class="text-xs text-[#8F98AA]">Frequency Plane</span>
            <button
              type="button"
              class="w-16 h-16 rounded-full bg-[#181C27] border-2 border-[#3E3530] grid place-items-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E5984B]"
              role="slider"
              [attr.aria-valuenow]="freqIndex()"
              aria-valuemin="0"
              aria-valuemax="3"
              aria-label="Frequency Plane Knob"
              (click)="cycleFreq()"
              (wheel)="onFreqWheel($event)"
            >
              <span class="w-full h-full relative block transition-transform duration-100" [style.transform]="'rotate(' + freqAngle() + 'deg)'">
                <span class="absolute top-1.5 left-1/2 -translate-x-1/2 w-1 h-3 rounded-sm bg-[#E5984B]"></span>
              </span>
            </button>
            <span class="text-xs font-mono font-semibold text-[#ECEEF2]">{{ freq() }}</span>
          </div>

          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col items-center gap-2.5 select-none">
            <span class="text-xs text-[#8F98AA]">Prose Gate</span>
            <button
              type="button"
              class="w-16 h-16 rounded-full bg-[#181C27] border-2 border-[#3E3530] grid place-items-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E5984B]"
              role="slider"
              [attr.aria-valuenow]="prose()"
              aria-valuemin="0"
              aria-valuemax="2"
              aria-label="Prose Gate Knob"
              (click)="cycleProse()"
              (wheel)="onProseWheel($event)"
            >
              <span class="w-full h-full relative block transition-transform duration-100" [style.transform]="'rotate(' + proseAngle() + 'deg)'">
                <span class="absolute top-1.5 left-1/2 -translate-x-1/2 w-1 h-3 rounded-sm bg-[#E5984B]"></span>
              </span>
            </button>
            <span class="text-xs font-mono font-semibold text-[#ECEEF2]">{{ proseLabel() }}</span>
          </div>

          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col items-center gap-2.5 select-none">
            <span class="text-xs text-[#8F98AA]">Scarcity Tariff</span>
            <div
              class="w-16 h-16 rounded-full bg-[#181C27] border-2 border-[#3E3530] grid place-items-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E5984B]"
              tabindex="0"
              role="slider"
              [attr.aria-valuenow]="tariff()"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-label="Scarcity Tariff Knob"
              (pointerdown)="startTariffDrag($event)"
              (wheel)="onTariffWheel($event)"
            >
              <div class="w-full h-full relative transition-transform duration-100" [style.transform]="'rotate(' + tariffAngle() + 'deg)'">
                <span class="absolute top-1.5 left-1/2 -translate-x-1/2 w-1 h-3 rounded-sm bg-[#E5984B]"></span>
              </div>
            </div>
            <span class="text-xs font-mono font-semibold text-[#ECEEF2] tabular-nums">{{ tariff() }}%</span>
          </div>

          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col items-center gap-2.5 select-none">
            <span class="text-xs text-[#8F98AA]">JIT / AOT Bias</span>
            <button
              type="button"
              class="w-16 h-16 rounded-full bg-[#181C27] border-2 border-[#3E3530] grid place-items-center cursor-pointer focus-visible:outline-2 focus-visible:outline-[#E5984B]"
              role="slider"
              [attr.aria-valuenow]="biasIndex()"
              aria-valuemin="0"
              aria-valuemax="2"
              aria-label="Compute Bias Knob"
              (click)="cycleBias()"
              (wheel)="onBiasWheel($event)"
            >
              <span class="w-full h-full relative block transition-transform duration-100" [style.transform]="'rotate(' + biasAngle() + 'deg)'">
                <span class="absolute top-1.5 left-1/2 -translate-x-1/2 w-1 h-3 rounded-sm bg-[#E5984B]"></span>
              </span>
            </button>
            <span class="text-xs font-mono font-semibold text-[#ECEEF2]">{{ bias() }}</span>
          </div>
        </div>

        <!-- ENDO Multicast Transmitter (1400B MTU Guard) -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span class="font-medium text-[#ECEEF2]">ENDO Multicast Transmitter (239.21.0.1:24100)</span>
            <span
              class="font-mono font-semibold tabular-nums"
              [class]="txByteLen() > 1400 ? 'text-[#F59E0B]' : 'text-[#34D399]'"
            >
              {{ txByteLen() }} / 1400 B · {{ txByteLen() > 1400 ? 'TCP Spillover' : 'Direct UDP' }}
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <input
              type="text"
              class="w-36 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="txChannel()"
              (input)="txChannel.set($any($event.target).value)"
              placeholder="endo.lab"
              aria-label="Broadcast Channel"
            />
            <input
              type="text"
              class="flex-1 min-w-[200px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="txPayload()"
              (input)="txPayload.set($any($event.target).value)"
              (keydown.enter)="transmitThrow()"
              placeholder="Thin $#!¤ beacon or RNode pointer..."
              aria-label="Broadcast Payload"
            />
            <button
              type="button"
              class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] text-xs font-semibold hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer"
              (click)="transmitThrow()"
            >
              Transmit Beacon
            </button>
          </div>
        </div>

        <!-- EXO Store-and-Forward Beacons -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-medium text-[#ECEEF2] tabular-nums">
              EXO Store-and-Forward Beacons ({{ beacons().length }})
            </span>
            <div class="flex flex-wrap items-center gap-2">
              <input
                type="text"
                class="w-56 bg-[#12151E] border border-[#262C3B] text-[#38BDF8] rounded px-2.5 py-1 text-xs font-mono"
                [value]="kaiserEd25519Sig()"
                (input)="kaiserEd25519Sig.set($any($event.target).value)"
                placeholder="sig=<128-hex Ed25519>"
                aria-label="Ed25519 Signature"
              />
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                (click)="syncExoBeacons()"
              >
                Sync Beacons
              </button>
            </div>
          </div>

          <div class="flex flex-col gap-1.5 max-h-52 overflow-y-auto">
            @for (b of beacons(); track b.seq) {
              <div class="flex flex-wrap items-center justify-between gap-3 bg-[#12151E] border border-[#262C3B] rounded px-3 py-2 text-xs font-mono tabular-nums">
                <div class="flex items-center gap-3">
                  <span class="text-[#E5984B] font-semibold">#{{ b.seq }}</span>
                  <span class="text-[#38BDF8]">{{ b.channel }}</span>
                  <span class="text-[#8F98AA]">{{ b.byteLength }} B</span>
                </div>
                <div class="flex items-center gap-3">
                  <code class="text-[#8F98AA]">{{ b.sha256Hex.slice(0, 16) }}&hellip;</code>
                  <button
                    type="button"
                    class="px-2.5 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#E5984B] hover:border-[#E5984B] text-xs cursor-pointer"
                    (click)="pullBeacon(b)"
                  >
                    Pull
                  </button>
                </div>
              </div>
            } @empty {
              <div class="text-xs text-[#8F98AA] py-4 text-center">
                No EXO beacons cached yet. Select Sync Beacons to pull store-and-forward headers.
              </div>
            }
          </div>

          @if (pulledData()) {
            <div class="bg-[#12151E] border border-[#262C3B] rounded px-3 py-2 text-xs font-mono flex items-center gap-2">
              <span class="text-[#E5984B] font-semibold">Sealed Payload:</span>
              <code class="text-[#34D399] break-all">{{ pulledData() }}</code>
            </div>
          }
        </div>
      </div>
    </app-aimcp-skeleton>
  `,
})
export class EndoExoModuleComponent {
  readonly skel = viewChild.required<AimcpSkeletonComponent>('skel');

  private readonly freqBands: readonly FreqBand[] = ['endo.lab', 'exo.relay', 'ether.music', 'silent'];
  private readonly biasModes: readonly ComputeBias[] = ['aot_space_o1', 'hybrid', 'jit_time_o1'];

  readonly freq = signal<FreqBand>('endo.lab');
  readonly prose = signal<ProseGate>(0);
  readonly tariff = signal<number>(75);
  readonly bias = signal<ComputeBias>('hybrid');

  readonly txChannel = signal<string>('endo.lab');
  readonly txPayload = signal<string>('beacon_ping');
  readonly kaiserEd25519Sig = signal<string>('');
  readonly beacons = signal<readonly ExoBeaconItem[]>([]);
  readonly pulledData = signal<string>('');

  private txSeq = 0;

  readonly freqIndex = computed(() => this.freqBands.indexOf(this.freq()));
  readonly freqAngle = computed(() => -120 + this.freqIndex() * 80);

  readonly proseAngle = computed(() => -110 + this.prose() * 110);
  readonly proseLabel = computed(() =>
    this.prose() === 0 ? '0 · Lights/Wire' : this.prose() === 1 ? '1 · Wire+Echo' : '2 · Ether Prose'
  );

  readonly tariffAngle = computed(() => -135 + (this.tariff() / 100) * 270);

  readonly biasIndex = computed(() => this.biasModes.indexOf(this.bias()));
  readonly biasAngle = computed(() => -110 + this.biasIndex() * 110);

  readonly txByteLen = computed(() => new TextEncoder().encode(this.txPayload()).byteLength);

  constructor() {
    effect(() => {
      const raw = this.skel().store.rawWireText();
      if (!raw) return;

      for (const row of raw.split('\u00a4')) {
        if (!row || row.startsWith('$') || row === '!') continue;
        const cells = row.split('#');

        if (cells[0] === 'beacon' && cells.length >= 6) {
          const seq = Number(cells[1]) || 0;
          const unixTs = Number(cells[2]) || 0;
          const channel = cells[3];
          const byteLength = Number(cells[4].replace('bytes=', '')) || 0;
          const sha256Hex = cells[5].replace('sha256=', '');
          this.beacons.update((prev) =>
            prev.some((b) => b.seq === seq)
              ? prev
              : [{ seq, unixTs, channel, byteLength, sha256Hex }, ...prev].slice(0, 64)
          );
        } else if (cells[0] === 'exo_data' && cells.length >= 3) {
          this.pulledData.set(unpackShitCell(cells.slice(2).join('#')));
        }
      }
    });
  }

  emitKnobFrame(): void {
    const stealth = this.freq() === 'silent' ? 1 : 0;
    this.skel().dispatchVerb(
      'knob',
      `freq=${this.freq()}#stealth=${stealth}#prose=${this.prose()}#tariff=${this.tariff()}#bias=${this.bias()}`
    );
  }

  cycleFreq(): void {
    this.freq.set(this.freqBands[(this.freqIndex() + 1) % this.freqBands.length]);
    this.emitKnobFrame();
  }

  onFreqWheel(e: WheelEvent): void {
    e.preventDefault();
    const d = e.deltaY < 0 ? 1 : -1;
    this.freq.set(this.freqBands[(this.freqIndex() + d + this.freqBands.length) % this.freqBands.length]);
    this.emitKnobFrame();
  }

  cycleProse(): void {
    this.prose.update((p) => ((p + 1) % 3) as ProseGate);
    this.emitKnobFrame();
  }

  onProseWheel(e: WheelEvent): void {
    e.preventDefault();
    const d = e.deltaY < 0 ? 1 : -1;
    this.prose.update((p) => ((p + d + 3) % 3) as ProseGate);
    this.emitKnobFrame();
  }

  onTariffWheel(e: WheelEvent): void {
    e.preventDefault();
    this.tariff.update((t) => Math.max(0, Math.min(100, t + (e.deltaY < 0 ? 5 : -5))));
    this.emitKnobFrame();
  }

  startTariffDrag(e: PointerEvent): void {
    const startY = e.clientY;
    const startVal = this.tariff();
    const onMove = (ev: PointerEvent) => {
      this.tariff.set(Math.max(0, Math.min(100, Math.round(startVal + (startY - ev.clientY) * 0.8))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      this.emitKnobFrame();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  cycleBias(): void {
    this.bias.set(this.biasModes[(this.biasIndex() + 1) % this.biasModes.length]);
    this.emitKnobFrame();
  }

  onBiasWheel(e: WheelEvent): void {
    e.preventDefault();
    const d = e.deltaY < 0 ? 1 : -1;
    this.bias.set(this.biasModes[(this.biasIndex() + d + this.biasModes.length) % this.biasModes.length]);
    this.emitKnobFrame();
  }

  transmitThrow(): void {
    const chan = this.txChannel().trim() || 'endo.lab';
    const body = this.txPayload().trim();
    if (!body) return;
    this.skel().dispatchVerb('throw', `${++this.txSeq}#${chan}#${packShitCell(body)}`);
  }

  syncExoBeacons(): void {
    const maxSeq = this.beacons().reduce((m, b) => Math.max(m, b.seq), 0);
    this.skel().dispatchVerb('exo_since', `${maxSeq}#32`);
  }

  pullBeacon(b: ExoBeaconItem): void {
    const sig = this.kaiserEd25519Sig().trim() || '0'.repeat(128);
    this.skel().dispatchVerb('exo_pull', `${b.seq}#${b.sha256Hex}#sig=${sig}`);
  }
}
