// S-PLANE: Pre-Flight Comprehension Gate & Sovereign Preempt
import { Component, computed, effect, signal, viewChild } from '@angular/core';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell } from '../o/shit-pack.util';

@Component({
  selector: 'app-preflight-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <app-aimcp-skeleton #skel capability="preflight_gate" stage="S2_BESPOKE">
      <div class="flex flex-col gap-4">
        <!-- Gate Status Banner -->
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg px-4 py-3 border text-xs"
          [class]="gateArmed()
            ? 'bg-[#0D1A15] border-[#1E4A36] text-[#34D399]'
            : 'bg-[#191314] border-[#4A2528] text-[#F59E0B]'"
        >
          <span class="font-semibold">
            {{ gateArmed() ? 'Gate Armed · Execution & Prose Unlocked' : 'Gate Locked · Awaiting 1-Line Triad Echo' }}
          </span>
          <span
            class="font-mono font-semibold tabular-nums"
            [class]="triadBytes() > 256 ? 'text-[#FB7185]' : 'text-[#8F98AA]'"
          >
            {{ triadBytes() }} / 256 B
          </span>
        </div>

        <!-- Structured O-S-P Triad Inputs -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
          <div class="text-xs font-medium text-[#ECEEF2]">1-Line O-S-P Triad Builder</div>
          <div class="flex flex-wrap items-center gap-2">
            <select
              class="bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="pDomain()"
              (change)="pDomain.set($any($event.target).value)"
              aria-label="P-Domain"
            >
              <option value="ax_wire_core">P:ax_wire_core</option>
              <option value="thejacket_osp_fabric">P:thejacket_osp_fabric</option>
              <option value="studio_dsp_96k">P:studio_dsp_96k</option>
            </select>

            <input
              type="text"
              class="flex-1 min-w-[130px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="oCell()"
              (input)="oCell.set($any($event.target).value)"
              placeholder="O:immutable_target"
              aria-label="Object Cell"
            />
            <input
              type="text"
              class="flex-1 min-w-[130px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="sCell()"
              (input)="sCell.set($any($event.target).value)"
              placeholder="S:mutable_worker"
              aria-label="Subject Cell"
            />
            <input
              type="text"
              class="flex-1 min-w-[130px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="pCell()"
              (input)="pCell.set($any($event.target).value)"
              placeholder="P:predicate_verb"
              aria-label="Predicate Cell"
            />
            <input
              type="number"
              class="w-16 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums"
              min="1"
              max="32"
              [value]="stepCount()"
              (input)="stepCount.set(+$any($event.target).value)"
              aria-label="Planned Step Count"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 bg-[#12151E] border border-[#262C3B] rounded px-3 py-2">
            <code class="text-xs font-mono text-[#38BDF8] break-all">{{ compiledFrame() }}</code>
            <button
              type="button"
              class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] text-xs font-semibold hover:brightness-110 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              [disabled]="triadBytes() > 256"
              (click)="armGate()"
            >
              Arm Triad
            </button>
          </div>
        </div>

        <!-- Sovereign Ed25519 Preempt / Veto -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
          <div class="text-xs font-medium text-[#FB7185]">Sovereign Override · Ed25519 Signed Preempt</div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              type="text"
              class="w-32 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="vetoTarget()"
              (input)="vetoTarget.set($any($event.target).value)"
              placeholder="all / coreId"
              aria-label="Preempt Target"
            />
            <input
              type="text"
              class="w-44 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="vetoReason()"
              (input)="vetoReason.set($any($event.target).value)"
              placeholder="sovereign_preempt"
              aria-label="Preempt Reason"
            />
            <input
              type="text"
              class="flex-1 min-w-[200px] bg-[#12151E] border border-[#262C3B] text-[#38BDF8] rounded px-3 py-1.5 text-xs font-mono"
              [value]="vetoSigHex()"
              (input)="vetoSigHex.set($any($event.target).value)"
              placeholder="sig=<128-hex Ed25519 signature>"
              aria-label="Ed25519 Signature"
            />
            <button
              type="button"
              class="px-3.5 py-1.5 rounded bg-[#4C1D24] border border-[#FB7185]/50 text-[#FECACA] text-xs font-semibold hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer"
              (click)="fireSovereignVeto()"
            >
              Trigger Override
            </button>
          </div>
        </div>
      </div>
    </app-aimcp-skeleton>
  `,
})
export class PreflightModuleComponent {
  readonly skel = viewChild.required<AimcpSkeletonComponent>('skel');

  readonly pDomain = signal<string>('ax_wire_core');
  readonly oCell = signal<string>('codec_v6.9');
  readonly sCell = signal<string>('luacore');
  readonly pCell = signal<string>('sync');
  readonly stepCount = signal<number>(2);
  readonly gateArmed = signal<boolean>(false);

  readonly vetoTarget = signal<string>('all');
  readonly vetoReason = signal<string>('sovereign_preempt');
  readonly vetoSigHex = signal<string>('');

  private reqSeq = 0;

  readonly compiledArgs = computed(() => {
    const o = packShitCell(this.oCell().trim() || 'O');
    const s = packShitCell(this.sCell().trim() || 'S');
    const p = packShitCell(this.pCell().trim() || 'P');
    const steps = Math.max(1, this.stepCount());
    return `r${this.reqSeq + 1}#P:${this.pDomain()}#O:${o}|S:${s}|P:${p}#steps:${steps}`;
  });

  readonly compiledFrame = computed(() => `preflight#${this.compiledArgs()}\u00a4`);
  readonly triadBytes = computed(() => new TextEncoder().encode(this.compiledFrame()).byteLength);

  constructor() {
    effect(() => {
      const raw = this.skel().store.rawWireText();
      if (raw.includes('PREFLIGHT_ARMED')) {
        this.gateArmed.set(true);
      } else if (raw.includes('HALT#') || raw.includes('fucked#')) {
        this.gateArmed.set(false);
      }
    });
  }

  armGate(): void {
    if (this.triadBytes() > 256) return;
    this.reqSeq++;
    const args = this.compiledArgs();
    if (this.skel().dispatchVerb('preflight', args)) {
      this.gateArmed.set(true);
    }
  }

  fireSovereignVeto(): void {
    const reqId = ++this.reqSeq;
    const target = packShitCell(this.vetoTarget().trim() || 'all');
    const reason = packShitCell(this.vetoReason().trim() || 'sovereign_preempt');
    const sig = this.vetoSigHex().trim() || '0'.repeat(128);
    this.skel().dispatchVerb('fuck', `${reqId}#${target}#${reason}#sig=${sig}`);
    this.gateArmed.set(false);
  }
}
