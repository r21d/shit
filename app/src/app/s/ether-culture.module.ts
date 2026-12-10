// S-PLANE: Ether Culture Notes & O-S-P-R Graph Edge Offload
import { Component, afterNextRender, computed, effect, signal, viewChild } from '@angular/core';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell, unpackShitCell } from '../o/shit-pack.util';

export type CultureTag = 'got_stuck' | 'im_perplexed' | 'sovereign_insight';

export interface EtherNoteItem {
  readonly seq: number;
  readonly tag: CultureTag;
  readonly target: string;
  readonly body: string;
}

@Component({
  selector: 'app-ether-culture-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <app-aimcp-skeleton #skel capability="ether_culture" stage="S2_BESPOKE">
      <div class="flex flex-col gap-4">
        <!-- Note Composer -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-col gap-2.5">
          <div class="flex flex-wrap items-center gap-2">
            <select
              class="bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
              [value]="selectedTag()"
              (change)="selectedTag.set($any($event.target).value)"
              aria-label="Ether Note Tag"
            >
              <option value="got_stuck">got_stuck</option>
              <option value="im_perplexed">im_perplexed</option>
              <option value="sovereign_insight">sovereign_insight</option>
            </select>

            <input
              type="text"
              class="w-44 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="targetNode()"
              (input)="targetNode.set($any($event.target).value)"
              placeholder="target (e.g. EBINXV)"
              aria-label="Target Node or Domain"
            />

            <button
              type="button"
              class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-medium cursor-pointer"
              (click)="refreshNotes()"
            >
              Pull Notes
            </button>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <input
              type="text"
              class="flex-1 min-w-[220px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-3 py-1.5 text-xs font-mono"
              [value]="noteBody()"
              (input)="noteBody.set($any($event.target).value)"
              (keydown.enter)="postNote()"
              placeholder="Offload blocker, anomaly, or insight to ether.stuck..."
              aria-label="Ether Note Body"
            />
            <button
              type="button"
              class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] text-xs font-semibold hover:brightness-110 cursor-pointer"
              (click)="postNote()"
            >
              Post Note
            </button>
          </div>
        </div>

        <!-- O-S-P-R Graph Edge Quick-Link Bar -->
        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3.5 flex flex-wrap items-center gap-2">
          <span class="text-xs font-mono font-semibold text-[#E5984B] mr-1">O-S-P-R Edge</span>
          <input
            type="text"
            class="w-32 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="graphO()"
            (input)="graphO.set($any($event.target).value)"
            placeholder="O:hash"
            aria-label="O Hash"
          />
          <input
            type="text"
            class="w-28 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="graphS()"
            (input)="graphS.set($any($event.target).value)"
            placeholder="S:node"
            aria-label="S Node"
          />
          <input
            type="text"
            class="w-40 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="graphP()"
            (input)="graphP.set($any($event.target).value)"
            placeholder="P:domain"
            aria-label="P Domain"
          />
          <input
            type="text"
            class="flex-1 min-w-[140px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="graphRel()"
            (input)="graphRel.set($any($event.target).value)"
            placeholder="rel:predicate"
            aria-label="Relation Predicate"
          />
          <button
            type="button"
            class="px-3 py-1.5 rounded bg-[#181C27] border border-[#38BDF8]/40 text-[#38BDF8] hover:border-[#38BDF8] text-xs font-medium cursor-pointer"
            (click)="upsertEdge()"
          >
            graph_up
          </button>
        </div>

        <!-- Filter Tabs + Live Note Board -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="px-2.5 py-1 rounded border text-xs font-mono cursor-pointer"
              [class]="filterTag() === 'all' ? 'bg-[#261B14] border-[#E5984B] text-[#E5984B]' : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA]'"
              (click)="filterTag.set('all')"
            >
              All ({{ notes().length }})
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded border text-xs font-mono cursor-pointer"
              [class]="filterTag() === 'got_stuck' ? 'bg-[#261B14] border-[#E5984B] text-[#E5984B]' : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA]'"
              (click)="filterTag.set('got_stuck')"
            >
              got_stuck
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded border text-xs font-mono cursor-pointer"
              [class]="filterTag() === 'im_perplexed' ? 'bg-[#261B14] border-[#E5984B] text-[#E5984B]' : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA]'"
              (click)="filterTag.set('im_perplexed')"
            >
              im_perplexed
            </button>
            <button
              type="button"
              class="px-2.5 py-1 rounded border text-xs font-mono cursor-pointer"
              [class]="filterTag() === 'sovereign_insight' ? 'bg-[#261B14] border-[#E5984B] text-[#E5984B]' : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA]'"
              (click)="filterTag.set('sovereign_insight')"
            >
              sovereign_insight
            </button>
          </div>
          @if (lastGraphSeq() > 0) {
            <span class="text-xs font-mono text-[#34D399] tabular-nums">Last R-Edge #{{ lastGraphSeq() }}</span>
          }
        </div>

        <div class="flex flex-col gap-2 max-h-64 overflow-y-auto">
          @for (n of filteredNotes(); track n.seq) {
            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg px-3.5 py-2.5 flex flex-col gap-1">
              <div class="flex items-center gap-2 text-xs font-mono">
                <span
                  class="font-semibold"
                  [class]="n.tag === 'got_stuck'
                    ? 'text-[#FB7185]'
                    : n.tag === 'im_perplexed'
                      ? 'text-[#38BDF8]'
                      : 'text-[#34D399]'"
                >
                  {{ n.tag }}
                </span>
                <span class="text-[#8F98AA]">@{{ n.target }}</span>
                <span class="ml-auto text-[#8F98AA] tabular-nums">#{{ n.seq }}</span>
              </div>
              <p class="m-0 text-xs text-[#ECEEF2]">{{ n.body }}</p>
            </div>
          } @empty {
            <div class="text-xs text-[#8F98AA] py-5 text-center border border-dashed border-[#262C3B] rounded-lg">
              No ether notes in active buffer. Post a blocker or select Pull Notes.
            </div>
          }
        </div>
      </div>
    </app-aimcp-skeleton>
  `,
})
export class EtherCultureModuleComponent {
  readonly skel = viewChild.required<AimcpSkeletonComponent>('skel');

  readonly selectedTag = signal<CultureTag>('got_stuck');
  readonly targetNode = signal<string>('EBINXV');
  readonly noteBody = signal<string>('');
  readonly filterTag = signal<'all' | CultureTag>('all');

  readonly graphO = signal<string>('O:codec_v6.9');
  readonly graphS = signal<string>('S:gMaulBM');
  readonly graphP = signal<string>('P:thejacket_osp_fabric');
  readonly graphRel = signal<string>('binds_wal_vault');
  readonly lastGraphSeq = signal<number>(0);

  private localSeq = 0;
  /** Server-persisted notes (.ax_state/ether_culture.shit), newest first. */
  readonly notes = signal<readonly EtherNoteItem[]>([]);

  readonly filteredNotes = computed(() => {
    const f = this.filterTag();
    const list = this.notes();
    return f === 'all' ? list : list.filter((n) => n.tag === f);
  });

  constructor() {
    afterNextRender(() => this.skel().dispatchVerb('notes', '#50'));

    effect(() => {
      const raw = this.skel().store.rawWireText();
      if (!raw) return;

      for (const row of raw.split('\u00a4')) {
        if (!row || row.startsWith('$') || row === '!') continue;
        const cells = row.split('#');

        if (cells[0] === 'graph_ok' && cells.length >= 2) {
          this.lastGraphSeq.set(Number(cells[1]) || 0);
        } else if ((cells[0] === 'note_item' || cells[0] === 'note_ok') && cells.length >= 4) {
          const seq = Number(cells[1]) || ++this.localSeq;
          const tag = (cells[2] as CultureTag) || 'got_stuck';
          const target = unpackShitCell(cells[3]);
          const body = cells.length >= 5 ? unpackShitCell(cells.slice(4).join('#')) : target;
          this.notes.update((prev) =>
            prev.some((x) => x.seq === seq)
              ? prev
              : [...prev, { seq, tag, target, body }].sort((a, b) => b.seq - a.seq).slice(0, 64)
          );
        }
      }
    });
  }

  postNote(): void {
    const body = this.noteBody().trim();
    if (!body) return;
    const tag = this.selectedTag();
    const target = this.targetNode().trim() || 'global';

    // The server assigns the seq and broadcasts note_ok to every console, this one included.
    this.skel().dispatchVerb('note', `${tag}#${packShitCell(target)}#${packShitCell(body)}`);
    this.noteBody.set('');
  }

  refreshNotes(): void {
    const f = this.filterTag() === 'all' ? '' : this.filterTag();
    this.skel().dispatchVerb('notes', `${f}#25`);
  }

  upsertEdge(): void {
    const o = packShitCell(this.graphO().trim() || 'O:root');
    const s = packShitCell(this.graphS().trim() || 'S:gMaulBM');
    const p = packShitCell(this.graphP().trim() || 'P:ax_wire_core');
    const rel = packShitCell(this.graphRel().trim() || 'linked');
    this.skel().dispatchVerb('graph_up', `${o}#${s}#${p}#${rel}`);
  }
}
