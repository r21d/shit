// S-PLANE: Zero-Token Proto Chains & Deterministic Macro Pads
import { Component, signal, viewChild } from '@angular/core';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell } from '../o/shit-pack.util';

export interface ProtoPadCard {
  readonly name: string;
  readonly pDomain: string;
  readonly targetNode: string;
  readonly argc: number;
  readonly stepsPreview: readonly string[];
}

@Component({
  selector: 'app-proto-chains-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <app-aimcp-skeleton #skel capability="proto_chains" stage="S2_BESPOKE">
      <div class="flex flex-col gap-4">
        <!-- Zero-Token Macro Pads -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
          @for (p of pads(); track p.name) {
            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-3">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-mono font-semibold text-[#E5984B]">{{ p.name }}</span>
                <span class="text-xs font-mono text-[#8F98AA]">{{ p.targetNode }} · P:{{ p.pDomain }}</span>
              </div>

              <div class="bg-[#12151E] border border-[#262C3B] rounded p-2.5 flex flex-col gap-1">
                @for (st of p.stepsPreview; track $index) {
                  <code class="text-xs font-mono text-[#38BDF8] break-all">{{ st }}</code>
                }
              </div>

              <div class="flex items-center gap-2 mt-auto">
                @if (p.argc > 0) {
                  <input
                    type="text"
                    class="flex-1 min-w-0 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
                    [value]="getArg(p.name)"
                    (input)="setArg(p.name, $any($event.target).value)"
                    placeholder="$1 argument..."
                    [attr.aria-label]="'Argument for ' + p.name"
                  />
                }
                <button
                  type="button"
                  class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] text-xs font-semibold hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer ml-auto"
                  (click)="runProto(p)"
                >
                  Run 0-Token Proto
                </button>
              </div>
            </div>
          }
        </div>

        <!-- Define New Chain (proto_def) -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-3">
          <div class="text-xs font-medium text-[#ECEEF2]">Define New Proto Chain (proto_def)</div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              type="text"
              class="w-44 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="newName()"
              (input)="newName.set($any($event.target).value)"
              placeholder="proto_name"
              aria-label="New Proto Name"
            />
            <input
              type="text"
              class="w-40 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="newTarget()"
              (input)="newTarget.set($any($event.target).value)"
              placeholder="target_node (gMaulBM)"
              aria-label="Target Node"
            />
            <input
              type="number"
              class="w-20 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono tabular-nums"
              min="0"
              max="8"
              [value]="newArgc()"
              (input)="newArgc.set(+$any($event.target).value)"
              aria-label="Argument Count"
            />
          </div>

          <textarea
            class="w-full bg-[#12151E] border border-[#262C3B] rounded px-3 py-2 text-xs font-mono text-[#38BDF8] resize-y"
            rows="2"
            [value]="newSteps()"
            (input)="newSteps.set($any($event.target).value)"
            placeholder="One command per line (compiled to step#1#local#...¤)"
            aria-label="Proto Chain Steps"
          ></textarea>

          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-mono text-[#8F98AA]">
              {{ lastDispatched() || 'Ready (0 LLM tokens per deterministic execution)' }}
            </span>
            <button
              type="button"
              class="px-3.5 py-1.5 rounded bg-[#181C27] border border-[#E5984B]/50 text-[#E5984B] hover:border-[#E5984B] text-xs font-medium cursor-pointer"
              (click)="defineProto()"
            >
              Register proto_def
            </button>
          </div>
        </div>
      </div>
    </app-aimcp-skeleton>
  `,
})
export class ProtoChainsModuleComponent {
  readonly skel = viewChild.required<AimcpSkeletonComponent>('skel');

  readonly pads = signal<readonly ProtoPadCard[]>([
    {
      name: 'ax_hygiene_and_push',
      pDomain: 'ax_wire_core',
      targetNode: 'EBINXV',
      argc: 1,
      stepsPreview: [
        '1: POST /api/ax/sanitize $1',
        '2: GET /api/ax/conformance',
      ],
    },
    {
      name: 'swarm_smoke_3',
      pDomain: 'ax_wire_core',
      targetNode: 'gMaulBM',
      argc: 0,
      stepsPreview: [
        '1: shit swarm start 3',
        '2: shit swarm test',
        '3: shit swarm stop',
      ],
    },
  ]);

  private readonly argMap = signal<Record<string, string>>({
    ax_hygiene_and_push: '$shit#ver#!6.9\u00a4node#EBINXV\u00a4!',
  });

  readonly newName = signal<string>('wal_checkpoint');
  readonly newTarget = signal<string>('gMaulBM');
  readonly newArgc = signal<number>(0);
  readonly newSteps = signal<string>('shit diag\nshit notes got_stuck 10');
  readonly lastDispatched = signal<string>('');

  getArg(name: string): string {
    return this.argMap()[name] ?? '';
  }

  setArg(name: string, val: string): void {
    this.argMap.update((m) => ({ ...m, [name]: val }));
  }

  runProto(pad: ProtoPadCard): void {
    const argVal = this.getArg(pad.name).trim();
    const wireArgs = pad.argc > 0 ? `${pad.name}#${packShitCell(argVal)}` : pad.name;
    this.skel().dispatchVerb('proto_run', wireArgs);
    this.lastDispatched.set(`Dispatched proto_run#${wireArgs}\u00a4`);
  }

  defineProto(): void {
    const name = this.newName().trim();
    if (!name) return;
    const target = this.newTarget().trim() || 'gMaulBM';
    const argc = Math.max(0, this.newArgc());
    const lines = this.newSteps()
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const encodedSteps = lines.map((cmd, idx) => `${idx + 1}#local#${packShitCell(cmd)}`).join('|');
    this.skel().dispatchVerb('proto_def', `${packShitCell(name)}#ax_wire_core#${packShitCell(target)}#${argc}#${encodedSteps}`);

    this.pads.update((prev) => [
      ...prev.filter((p) => p.name !== name),
      {
        name,
        pDomain: 'ax_wire_core',
        targetNode: target,
        argc,
        stepsPreview: lines.map((cmd, idx) => `${idx + 1}: ${cmd}`),
      },
    ]);
    this.lastDispatched.set(`Registered proto_def#${name}\u00a4 (${lines.length} steps)`);
  }
}
