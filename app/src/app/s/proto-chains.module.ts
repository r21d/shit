// S-PLANE: Zero-Token Proto Chains & Deterministic Macro Pads
import { Component, afterNextRender, effect, signal, viewChild } from '@angular/core';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell, unpackShitCell } from '../o/shit-pack.util';

export interface ProtoPadCard {
  readonly name: string;
  readonly pDomain: string;
  readonly targetNode: string;
  readonly argc: number;
  readonly stepsPreview: readonly string[];
}

export interface ProtoRun {
  readonly name: string;
  readonly steps: number;
  readonly ok: number;
  readonly ms: number;
  readonly rows: Array<{ idx: number; ok: boolean; out: string }>;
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
          } @empty {
            <span class="text-xs text-[#8F98AA]">No proto chains loaded. Connect the radio to load them from the server.</span>
          }
        </div>

        <!-- Last run: one row per executed step -->
        @if (lastRun(); as run) {
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-2">
            <div class="flex items-center justify-between text-xs font-mono">
              <span class="text-[#ECEEF2] font-semibold">{{ run.name }}</span>
              <span class="tabular-nums" [class]="run.ok === run.steps ? 'text-[#34D399]' : 'text-[#FB7185]'">
                {{ run.ok }}/{{ run.steps }} steps · {{ run.ms }} ms
              </span>
            </div>
            @for (st of run.rows; track st.idx) {
              <div class="flex gap-2 text-xs font-mono">
                <span class="shrink-0 tabular-nums" [class]="st.ok ? 'text-[#34D399]' : 'text-[#FB7185]'">{{ st.idx }} {{ st.ok ? 'ok' : 'err' }}</span>
                <code class="text-[#8F98AA] break-all whitespace-pre-wrap">{{ st.out }}</code>
              </div>
            }
          </div>
        }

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
            placeholder="One step per line: GET /api/ax/scopes · POST /api/ax/sanitize $1 · notes#got_stuck#5 · shit ver (shell, needs armed gate)"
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

  /** Loaded from the server with proto_list; the server persists them in .ax_state/proto_chains.shit. */
  readonly pads = signal<readonly ProtoPadCard[]>([]);
  readonly lastRun = signal<ProtoRun | null>(null);

  private readonly argMap = signal<Record<string, string>>({
    ax_hygiene_and_push: 'Sure! here you go: $shit#ver#!6.9\u00a4node#EBINXV\u00a4!',
  });

  readonly newName = signal<string>('wal_checkpoint');
  readonly newTarget = signal<string>('gMaulBM');
  readonly newArgc = signal<number>(0);
  readonly newSteps = signal<string>('diag#\nnotes#got_stuck#10');
  readonly lastDispatched = signal<string>('');

  constructor() {
    afterNextRender(() => this.skel().dispatchVerb('proto_list', ''));

    effect(() => {
      const raw = this.skel().store.rawWireText();
      if (!raw) return;
      let run: ProtoRun | null = null;
      const listed: ProtoPadCard[] = [];
      for (const row of raw.split('\u00a4')) {
        const cells = row.split('#');
        if (cells[0] === 'proto_item' && cells.length >= 6) {
          const steps = cells.slice(5).map(unpackShitCell);
          listed.push({
            name: unpackShitCell(cells[1]),
            pDomain: cells[2],
            targetNode: unpackShitCell(cells[3]),
            argc: Number(cells[4]) || 0,
            stepsPreview: steps.map((s, i) => `${i + 1}: ${s}`),
          });
        } else if (cells[0] === 'proto_ok' && cells[2]?.startsWith('steps=')) {
          run = {
            name: unpackShitCell(cells[1]),
            steps: Number(cells[2].slice(6)) || 0,
            ok: Number(cells[3]?.slice(3)) || 0,
            ms: Number(cells[4]?.slice(3)) || 0,
            rows: [],
          };
        } else if (cells[0] === 'proto_step' && run) {
          run.rows.push({ idx: Number(cells[1]) || 0, ok: cells[2] === 'ok', out: unpackShitCell(cells.slice(3).join('#')) });
        } else if (cells[0] === 'proto_ok' && cells[2] === 'defined') {
          this.lastDispatched.set(`Registered ${unpackShitCell(cells[1])} (${cells[3]}, ${cells[4]})`);
          this.skel().dispatchVerb('proto_list', '');
        } else if (cells[0] === 'ctl' && (cells[2] === 'ERR' || cells[2] === 'REJECT' || cells[2] === 'HALT') && /PROTO|proto/.test(row)) {
          this.lastDispatched.set(`${cells[2]} ${cells.slice(3).map(unpackShitCell).join(' ')}`);
        }
      }
      if (listed.length) this.pads.set(listed);
      if (run) this.lastRun.set(run);
    });
  }

  getArg(name: string): string {
    return this.argMap()[name] ?? '';
  }

  setArg(name: string, val: string): void {
    this.argMap.update((m) => ({ ...m, [name]: val }));
  }

  runProto(pad: ProtoPadCard): void {
    const argVal = this.getArg(pad.name).trim();
    const wireArgs = pad.argc > 0 ? `${packShitCell(pad.name)}#${packShitCell(argVal)}` : packShitCell(pad.name);
    this.skel().dispatchVerb('proto_run', wireArgs);
    this.lastDispatched.set(`Dispatched proto_run#${wireArgs}\u00a4`);
  }

  defineProto(): void {
    const name = this.newName().trim();
    if (!name) return;
    const target = this.newTarget().trim() || 'gMaulBM';
    const argc = Math.max(0, this.newArgc());
    const steps = this.newSteps()
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (steps.length === 0) return;
    // One packed cell per step, so steps may contain '#', '|' or spaces.
    this.skel().dispatchVerb('proto_def', `${packShitCell(name)}#ax_wire_core#${packShitCell(target)}#${argc}#${steps.map(packShitCell).join('#')}`);
    this.lastDispatched.set(`Sent proto_def#${name} (${steps.length} steps)`);
  }
}