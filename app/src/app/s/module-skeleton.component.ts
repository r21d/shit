// S-PLANE: Mutable Surface Skeleton bound to an immutable O-Contract
import { Component, computed, inject, input, signal } from '@angular/core';
import {
  AIMCP_CONTRACTS,
  validateCapabilityFrame,
  type CapabilityId,
  type ContractValidationResult,
} from '../o/aimcp.contracts';
import { ShitWireService } from '../r/shit-wire.service';

@Component({
  selector: 'app-aimcp-skeleton',
  template: `
    <article
      class="bg-[#12151E] border border-[#262C3B] rounded-lg p-5 flex flex-col gap-4"
      [attr.data-cap]="contract().id"
      [attr.data-stage]="stage()"
    >
      <header class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262C3B]">
        <div class="flex flex-wrap items-baseline gap-2.5">
          <h2 class="text-base font-semibold text-[#ECEEF2] tracking-tight m-0">
            {{ contract().label }}
          </h2>
          <span class="text-xs font-mono text-[#E5984B]">O:{{ contract().id }}</span>
          <span class="text-xs text-[#8F98AA]" aria-hidden="true">·</span>
          <span class="text-xs font-mono text-[#8F98AA]">{{ stage() }}</span>
        </div>
        <div class="text-xs font-mono text-[#8F98AA] tabular-nums">
          Verbs: {{ contract().inboundVerbs.join(' · ') }}
        </div>
      </header>

      <section class="min-h-[3rem]">
        <ng-content />
      </section>

      @if (lastValidation(); as check) {
        <div
          class="px-3 py-2 rounded border text-xs font-mono flex flex-wrap items-center justify-between gap-2"
          [class]="check.valid
            ? 'bg-[#0D1418] border-[#1E3A2F] text-[#34D399]'
            : 'bg-[#1A1014] border-[#4C1D24] text-[#FB7185]'"
        >
          <span>
            {{ check.valid ? 'CONTRACT PASS' : 'CONTRACT VIOLATION' }} ·
            {{ check.violation || ('verb=' + check.verb + ' · ' + lastFrame()) }}
          </span>
          <span class="tabular-nums">{{ check.byteLength }} / {{ check.maxFrameBytes }} B</span>
        </div>
      }

      <footer class="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#262C3B] text-xs font-mono text-[#8F98AA]">
        <span>Domain: {{ contract().pDomain }} · {{ contract().invariantNote }}</span>
        <span class="tabular-nums">Ceiling &le; {{ contract().maxFrameBytes }} B</span>
      </footer>
    </article>
  `,
})
export class AimcpSkeletonComponent {
  readonly store = inject(ShitWireService);
  readonly capability = input.required<CapabilityId>();
  readonly stage = input<'S0_SKELETON' | 'S1_WIRED' | 'S2_BESPOKE'>('S2_BESPOKE');

  readonly contract = computed(() => AIMCP_CONTRACTS[this.capability()]);
  readonly lastFrame = signal<string>('');
  readonly lastValidation = signal<ContractValidationResult | null>(null);

  dispatchVerb(verb: string, argsWire: string): boolean {
    const frame = `${verb}#${argsWire}\u00a4`;
    const check = validateCapabilityFrame(this.capability(), verb, frame);
    this.lastFrame.set(frame);
    this.lastValidation.set(check);
    if (!check.valid) {
      return false;
    }
    this.store.sendWire(frame);
    return true;
  }
}
