// S-PLANE: Bespoke Signal Table, 90° Person-Rotated Kanban, Individual Gang Throttling & Repeat-Scour Control Desk
import { Component, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { type AgentBinding } from '../o/agent-scope';
import {
  type LoopMode,
  type SignalRow,
  type TableSortBy,
} from '../o/headless-table-router';
import { packShitCell } from '../o/shit-pack.util';
import { ShitWireService } from '../r/shit-wire.service';
import { AimcpSkeletonComponent } from './module-skeleton.component';

type BoardViewMode = 'kanban90' | 'kanban' | 'clip_matrix' | 'matrix';
type KanbanGroupField = 'status' | 'loopMode' | 'ackState' | 'weightBand';

const ALL_COLUMNS = [
  'id',
  'assignee',
  'weight',
  'status',
  'param_in',
  'signal_out',
  'loop_mode',
  'ack',
  'attempts',
] as const;

interface KanbanLane {
  readonly key: string;
  readonly label: string;
  readonly rows: readonly SignalRow[];
}

interface PersonColumn {
  readonly agentId: string;
  readonly binding: AgentBinding | null;
  readonly rows: readonly SignalRow[];
}

@Component({
  selector: 'app-table-router-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <div class="flex flex-col gap-5">
      <app-aimcp-skeleton #skel capability="table_router" stage="S2_BESPOKE">
        <div class="flex flex-col gap-5">
          <!-- Top Control Desk Strip: Active Table, View Mode Rotation, Sort & Column Filter -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <!-- Single-Active-Table Switcher -->
              <div class="flex flex-wrap items-center gap-2">
                <label class="text-xs font-mono text-[#8F98AA]" for="active-table-select">Table</label>
                <select
                  id="active-table-select"
                  class="bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
                  [value]="store.activeTableMeta().tableName"
                  (change)="selectTable($any($event.target).value)"
                >
                  @for (tbl of store.availableTables(); track tbl) {
                    <option [value]="tbl">{{ tbl }}</option>
                  }
                </select>
                <input
                  type="text"
                  class="w-32 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
                  [value]="newTableName()"
                  (input)="newTableName.set($any($event.target).value)"
                  placeholder="new_table"
                  aria-label="New or Target Table Name"
                />
                <button
                  type="button"
                  class="px-2.5 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-mono cursor-pointer whitespace-nowrap"
                  (click)="createOrSwitchTable()"
                >
                  Spool Table
                </button>
              </div>

              <!-- View Rotation Switcher -->
              <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Projection View Mode">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors whitespace-nowrap"
                  [class]="viewMode() === 'kanban90'
                    ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                    : 'bg-[#12151E] border-[#262C3B] text-[#8F98AA] hover:text-[#ECEEF2]'"
                  (click)="viewMode.set('kanban90')"
                >
                  Kanban 90° (Per Person)
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors whitespace-nowrap"
                  [class]="viewMode() === 'kanban'
                    ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                    : 'bg-[#12151E] border-[#262C3B] text-[#8F98AA] hover:text-[#ECEEF2]'"
                  (click)="viewMode.set('kanban')"
                >
                  Kanban (By Field)
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors whitespace-nowrap"
                  [class]="viewMode() === 'clip_matrix'
                    ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                    : 'bg-[#12151E] border-[#262C3B] text-[#8F98AA] hover:text-[#ECEEF2]'"
                  (click)="viewMode.set('clip_matrix')"
                >
                  DAW Clip Matrix
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors whitespace-nowrap"
                  [class]="viewMode() === 'matrix'
                    ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                    : 'bg-[#12151E] border-[#262C3B] text-[#8F98AA] hover:text-[#ECEEF2]'"
                  (click)="viewMode.set('matrix')"
                >
                  Table Matrix
                </button>
              </div>

              <!-- Sort Order & Group Column Selector -->
              <div class="flex flex-wrap items-center gap-2">
                @if (viewMode() === 'kanban') {
                  <label class="text-xs font-mono text-[#8F98AA]" for="kanban-group-field">Columns</label>
                  <select
                    id="kanban-group-field"
                    class="bg-[#12151E] border border-[#262C3B] text-[#38BDF8] rounded px-2.5 py-1.5 text-xs font-mono"
                    [value]="kanbanGroupField()"
                    (change)="kanbanGroupField.set($any($event.target).value)"
                  >
                    <option value="status">group=status</option>
                    <option value="loopMode">group=loop_mode</option>
                    <option value="ackState">group=ack_state</option>
                    <option value="weightBand">group=weight_band</option>
                  </select>
                }

                <label class="text-xs font-mono text-[#8F98AA]" for="sort-by-select">Sort</label>
                <select
                  id="sort-by-select"
                  class="bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
                  [value]="store.activeTableMeta().sortBy"
                  (change)="changeSort($any($event.target).value)"
                >
                  <option value="assignee">assignee</option>
                  <option value="weight">weight (desc)</option>
                  <option value="status">status</option>
                  <option value="id">id</option>
                </select>
              </div>
            </div>

            <!-- Selectable Column Datatype Filter & Weight Sliders Bar -->
            <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1D2230]">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="text-[11px] font-mono text-[#8F98AA] mr-1">Visible #cols:</span>
                @for (col of allColumns; track col) {
                  <button
                    type="button"
                    class="px-2 py-1 rounded border text-[11px] font-mono cursor-pointer transition-colors whitespace-nowrap"
                    [class]="isColVisible(col)
                      ? 'bg-[#181C27] border-[#38BDF8]/60 text-[#38BDF8]'
                      : 'bg-[#12151E] border-[#262C3B] text-[#8F98AA]'"
                    (click)="toggleColumn(col)"
                  >
                    {{ isColVisible(col) ? '● ' : '○ ' }}{{ col }}
                  </button>
                }
              </div>

              <div class="flex flex-wrap items-center gap-3 text-[11px] font-mono text-[#8F98AA] tabular-nums">
                <label class="flex items-center gap-1.5">
                  <span>W:wt={{ wWeight().toFixed(2) }}</span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    class="w-16 accent-[#E5984B] cursor-pointer"
                    [value]="wWeight()"
                    (change)="updateColWeights(+$any($event.target).value, wStatus(), wAssignee())"
                    aria-label="Weight column tuning"
                  />
                </label>
                <label class="flex items-center gap-1.5">
                  <span>W:st={{ wStatus().toFixed(2) }}</span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    class="w-16 accent-[#E5984B] cursor-pointer"
                    [value]="wStatus()"
                    (change)="updateColWeights(wWeight(), +$any($event.target).value, wAssignee())"
                    aria-label="Status column tuning"
                  />
                </label>
                <label class="flex items-center gap-1.5">
                  <span>W:ai={{ wAssignee().toFixed(2) }}</span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    class="w-16 accent-[#E5984B] cursor-pointer"
                    [value]="wAssignee()"
                    (change)="updateColWeights(wWeight(), wStatus(), +$any($event.target).value)"
                    aria-label="Assignee column tuning"
                  />
                </label>
              </div>
            </div>
          </div>

          <!-- Individual Gang Throttling Deck -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-xs font-semibold text-[#ECEEF2] m-0">
                  Individual Gang Throttling (agent_throttle#)
                </h3>
                <p class="text-[11px] text-[#8F98AA] m-0 mt-0.5">
                  Per-agent dispatch rate limit enforced on clip_trigger, param_grid&#64;worker, and repeat-scour broadcasts
                </p>
              </div>
              <div class="flex items-center gap-2 text-xs font-mono">
                <button
                  type="button"
                  class="px-2.5 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#34D399] cursor-pointer"
                  (click)="setAllThrottles(100)"
                >
                  Open All 100%
                </button>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#FB7185] hover:border-[#FB7185] cursor-pointer"
                  (click)="setAllThrottles(0)"
                >
                  Mute Fleet 0%
                </button>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5">
              @for (b of store.agentBindings(); track b.agentId) {
                <div class="bg-[#12151E] border border-[#262C3B] rounded-md p-2.5 flex flex-col gap-2">
                  <div class="flex items-center justify-between gap-1 text-xs font-mono">
                    <span class="font-semibold text-[#E5984B]">{{ b.agentId }}</span>
                    <span
                      class="tabular-nums font-semibold"
                      [class]="b.throttlePct === 0
                        ? 'text-[#FB7185]'
                        : b.throttlePct < 100
                          ? 'text-[#E5984B]'
                          : 'text-[#34D399]'"
                    >
                      {{ b.throttlePct }}%
                    </span>
                  </div>
                  <div class="flex items-center justify-between text-[11px] font-mono text-[#8F98AA]">
                    <span class="truncate">{{ b.coreBinding }}</span>
                    <span class="tabular-nums">
                      {{ b.throttlePct === 0 ? 'HALT' : b.cooldownMs === 0 ? '0ms' : b.cooldownMs + 'ms' }}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    class="w-full accent-[#E5984B] cursor-pointer"
                    [value]="b.throttlePct"
                    (change)="setAgentThrottle(b.agentId, +$any($event.target).value)"
                    [attr.aria-label]="'Throttle percent for ' + b.agentId"
                  />
                  <div class="grid grid-cols-3 gap-1 text-[10px] font-mono">
                    <button
                      type="button"
                      class="py-0.5 rounded bg-[#0B0D12] border border-[#262C3B] text-[#8F98AA] hover:text-[#FB7185] cursor-pointer"
                      (click)="setAgentThrottle(b.agentId, 0)"
                    >
                      0%
                    </button>
                    <button
                      type="button"
                      class="py-0.5 rounded bg-[#0B0D12] border border-[#262C3B] text-[#8F98AA] hover:text-[#E5984B] cursor-pointer"
                      (click)="setAgentThrottle(b.agentId, 50)"
                    >
                      50%
                    </button>
                    <button
                      type="button"
                      class="py-0.5 rounded bg-[#0B0D12] border border-[#262C3B] text-[#8F98AA] hover:text-[#34D399] cursor-pointer"
                      (click)="setAgentThrottle(b.agentId, 100)"
                    >
                      100%
                    </button>
                  </div>
                </div>
              }
            </div>
          </div>

          <!-- VIEW 1: 90° Rotated Kanban (One Column Per Deployed Person) -->
          @if (viewMode() === 'kanban90') {
            <div class="flex flex-col gap-2">
              <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#8F98AA]">
                <span>90° Rotated Person Board · 1 Column per Deployed Agent · Cards show selected #cols</span>
                <span class="tabular-nums">{{ personColumns().length }} person columns · {{ store.signalTableRows().length }} ticket rows</span>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 items-start">
                @for (col of personColumns(); track col.agentId) {
                  <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg flex flex-col min-w-0">
                    <!-- Column Header: Person + Throttle -->
                    <div class="p-3 border-b border-[#262C3B] flex flex-col gap-1.5">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-mono font-semibold text-[#E5984B]">{{ col.agentId }}</span>
                        <span class="text-[11px] font-mono text-[#8F98AA] tabular-nums">{{ col.rows.length }} row(s)</span>
                      </div>
                      @if (col.binding; as b) {
                        <div class="flex items-center justify-between text-[11px] font-mono text-[#8F98AA]">
                          <span class="truncate text-[#38BDF8]">{{ b.coreBinding }}</span>
                          <span
                            class="tabular-nums"
                            [class]="b.throttlePct === 0 ? 'text-[#FB7185]' : b.throttlePct < 100 ? 'text-[#E5984B]' : 'text-[#34D399]'"
                          >
                            {{ b.throttlePct }}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="100"
                          step="10"
                          class="w-full accent-[#E5984B] cursor-pointer"
                          [value]="b.throttlePct"
                          (change)="setAgentThrottle(col.agentId, +$any($event.target).value)"
                          [attr.aria-label]="'Column throttle for ' + col.agentId"
                        />
                      }
                    </div>

                    <!-- Stacked Ticket Cards for this Person -->
                    <div class="p-2.5 flex flex-col gap-2.5">
                      @for (row of col.rows; track row.rowId) {
                        <div class="bg-[#12151E] border border-[#262C3B] rounded-md p-2.5 flex flex-col gap-2 text-xs">
                          <div class="flex items-center justify-between gap-1 font-mono">
                            @if (isColVisible('id')) {
                              <span class="font-semibold text-[#ECEEF2]">{{ row.rowId }}</span>
                            }
                            @if (isColVisible('weight')) {
                              <span class="text-[#E5984B] tabular-nums">w={{ row.weight.toFixed(2) }}</span>
                            }
                          </div>

                          <div class="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono">
                            @if (isColVisible('status')) {
                              <span [class]="statusClass(row.status)">{{ row.status }}</span>
                            }
                            @if (isColVisible('ack')) {
                              <span [class]="ackClass(row.ackState)">
                                {{ row.ackState }}
                                @if (isColVisible('attempts')) {
                                  <span class="tabular-nums">({{ row.attempts }})</span>
                                }
                              </span>
                            }
                          </div>

                          @if (isColVisible('param_in')) {
                            <div class="bg-[#0B0D12] border border-[#1E2433] rounded px-2 py-1 text-[11px] font-mono text-[#38BDF8] break-all">
                              {{ row.paramIn }}
                            </div>
                          }

                          @if (isColVisible('signal_out')) {
                            <div class="text-[11px] font-mono text-[#8F98AA] break-all">
                              &rarr; {{ row.signalOut }}
                            </div>
                          }

                          @if (isColVisible('loop_mode')) {
                            <div class="text-[11px] font-mono text-[#C084FC]">
                              mode={{ row.loopMode }}
                            </div>
                          }

                          <!-- Card Action Controls -->
                          <div class="flex flex-wrap items-center gap-1 pt-1 border-t border-[#1D2230]">
                            <button
                              type="button"
                              class="px-2 py-1 rounded bg-[#E5984B] text-[#0B0D12] font-mono text-[11px] font-semibold hover:brightness-110 cursor-pointer"
                              (click)="triggerClip(row.rowId)"
                            >
                              Fire
                            </button>
                            <button
                              type="button"
                              class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#34D399] hover:border-[#34D399] font-mono text-[11px] cursor-pointer"
                              (click)="ackTicket(row.rowId)"
                            >
                              ACK
                            </button>
                            <button
                              type="button"
                              class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#C084FC] hover:border-[#C084FC] font-mono text-[11px] cursor-pointer"
                              (click)="triggerClip(row.rowId, row.loopMode === 'muted' ? 'one_shot' : 'muted')"
                            >
                              {{ row.loopMode === 'muted' ? 'Unmute' : 'Mute' }}
                            </button>
                          </div>
                        </div>
                      } @empty {
                        <div class="text-[11px] font-mono text-[#8F98AA] py-4 text-center">
                          No rows assigned
                        </div>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>
          }

          <!-- VIEW 2: Selectable Field Kanban (Columns grouped by status / loop_mode / ack / weight) -->
          @if (viewMode() === 'kanban') {
            <div class="flex flex-col gap-2">
              <div class="flex items-center justify-between text-xs font-mono text-[#8F98AA]">
                <span>Field-Grouped Kanban · Columns spooled from {{ kanbanGroupField() }}</span>
                <span class="tabular-nums">{{ kanbanLanes().length }} lane(s)</span>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
                @for (lane of kanbanLanes(); track lane.key) {
                  <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg flex flex-col">
                    <div class="p-3 border-b border-[#262C3B] flex items-center justify-between text-xs font-mono">
                      <span class="font-semibold text-[#38BDF8]">{{ lane.label }}</span>
                      <span class="text-[#8F98AA] tabular-nums">{{ lane.rows.length }}</span>
                    </div>

                    <div class="p-2.5 flex flex-col gap-2.5">
                      @for (row of lane.rows; track row.rowId) {
                        <div class="bg-[#12151E] border border-[#262C3B] rounded-md p-2.5 flex flex-col gap-1.5 text-xs font-mono">
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-semibold text-[#ECEEF2]">{{ row.rowId }}</span>
                            <span class="text-[#E5984B]">{{ row.assignee }}</span>
                          </div>
                          @if (isColVisible('weight')) {
                            <div class="text-[11px] text-[#8F98AA] tabular-nums">
                              weight={{ row.weight.toFixed(2) }} · {{ row.loopMode }} · {{ row.ackState }} ({{ row.attempts }})
                            </div>
                          }
                          @if (isColVisible('param_in')) {
                            <div class="text-[11px] text-[#38BDF8] break-all">{{ row.paramIn }}</div>
                          }
                          @if (isColVisible('signal_out')) {
                            <div class="text-[11px] text-[#8F98AA] break-all">&rarr; {{ row.signalOut }}</div>
                          }
                          <div class="flex items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              class="px-2 py-1 rounded bg-[#E5984B] text-[#0B0D12] text-[11px] font-semibold cursor-pointer"
                              (click)="triggerClip(row.rowId)"
                            >
                              Fire
                            </button>
                            <button
                              type="button"
                              class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#C084FC] text-[11px] cursor-pointer"
                              (click)="triggerClip(row.rowId, 'overdub')"
                            >
                              Overdub
                            </button>
                            <button
                              type="button"
                              class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#34D399] text-[11px] cursor-pointer"
                              (click)="ackTicket(row.rowId)"
                            >
                              ACK
                            </button>
                          </div>
                        </div>
                      } @empty {
                        <div class="text-[11px] font-mono text-[#8F98AA] py-4 text-center">Empty lane</div>
                      }
                    </div>
                  </div>
                }
              </div>
            </div>
          }

          <!-- VIEW 3: DAW / Loop-Pedal Session Clip Matrix (Rows x Agent Columns) -->
          @if (viewMode() === 'clip_matrix') {
            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr class="border-b border-[#262C3B] text-[#8F98AA]">
                    <th class="py-2.5 px-3 font-medium">Track / Param</th>
                    @for (col of personColumns(); track col.agentId) {
                      <th class="py-2.5 px-3 font-medium text-[#E5984B]">{{ col.agentId }}</th>
                    }
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#1A1F2B]">
                  @for (row of store.signalTableRows(); track row.rowId) {
                    <tr>
                      <td class="py-2.5 px-3 min-w-[190px] bg-[#10131B]">
                        <div class="flex items-center justify-between gap-2">
                          <span class="font-semibold text-[#ECEEF2]">{{ row.rowId }} · {{ row.loopMode }}</span>
                          <span class="text-[#E5984B]">s={{ compositeScore(row).toFixed(2) }}</span>
                        </div>
                        <div class="text-[11px] text-[#38BDF8] truncate max-w-[14rem] mt-0.5">{{ row.paramIn }}</div>
                      </td>
                      @for (col of personColumns(); track col.agentId) {
                        <td class="p-1.5 min-w-[135px]">
                          @if (row.assignee.toUpperCase() === col.agentId.toUpperCase()) {
                            <button
                              type="button"
                              class="w-full text-left rounded px-2.5 py-2 border cursor-pointer transition-colors"
                              [class]="row.status === 'DONE' || row.status === 'LOOPING'
                                ? 'bg-[#0D1E18] border-[#34D399]/60 text-[#34D399]'
                                : row.status === 'MUTED'
                                  ? 'bg-[#1A1014] border-[#FB7185]/60 text-[#FB7185]'
                                  : 'bg-[#261B15] border-[#E5984B]/70 text-[#E5984B]'"
                              (click)="triggerClip(row.rowId)"
                            >
                              <div class="font-semibold text-[11px]">{{ row.status }} · {{ row.ackState }}</div>
                              <div class="text-[10px] text-[#ECEEF2]/80 truncate mt-0.5">{{ row.signalOut }}</div>
                            </button>
                          } @else {
                            <button
                              type="button"
                              class="w-full rounded px-2 py-2 border border-dashed border-[#262C3B] text-[#8F98AA] hover:border-[#E5984B] hover:text-[#E5984B] text-[11px] cursor-pointer"
                              (click)="reassignRow(row, col.agentId)"
                            >
                              + Route
                            </button>
                          }
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <!-- VIEW 4: Matrix Table View (1 DB Row = 1 Canonical SHIT Row) -->
          @if (viewMode() === 'matrix') {
            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr class="border-b border-[#262C3B] text-[#8F98AA]">
                    @if (isColVisible('id')) {
                      <th class="py-2.5 px-3 font-medium">ID</th>
                    }
                    @if (isColVisible('assignee')) {
                      <th class="py-2.5 px-3 font-medium">Assignee</th>
                    }
                    @if (isColVisible('weight')) {
                      <th class="py-2.5 px-3 font-medium">Weight</th>
                    }
                    @if (isColVisible('status')) {
                      <th class="py-2.5 px-3 font-medium">Status</th>
                    }
                    @if (isColVisible('loop_mode')) {
                      <th class="py-2.5 px-3 font-medium">Loop Mode</th>
                    }
                    @if (isColVisible('ack')) {
                      <th class="py-2.5 px-3 font-medium">ACK</th>
                    }
                    @if (isColVisible('attempts')) {
                      <th class="py-2.5 px-3 font-medium">Tries</th>
                    }
                    @if (isColVisible('param_in')) {
                      <th class="py-2.5 px-3 font-medium">Param In</th>
                    }
                    @if (isColVisible('signal_out')) {
                      <th class="py-2.5 px-3 font-medium">Signal Out</th>
                    }
                    <th class="py-2.5 px-3 font-medium">Score</th>
                    <th class="py-2.5 px-3 font-medium text-right">Pedal &amp; Ticket</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#1A1F2B]">
                  @for (row of store.signalTableRows(); track row.rowId) {
                    <tr class="hover:bg-[#12151E]">
                      @if (isColVisible('id')) {
                        <td class="py-2 px-3 font-semibold text-[#ECEEF2]">{{ row.rowId }}</td>
                      }
                      @if (isColVisible('assignee')) {
                        <td class="py-2 px-3 text-[#E5984B]">{{ row.assignee }}</td>
                      }
                      @if (isColVisible('weight')) {
                        <td class="py-2 px-3 text-[#ECEEF2]">{{ row.weight.toFixed(2) }}</td>
                      }
                      @if (isColVisible('status')) {
                        <td class="py-2 px-3" [class]="statusClass(row.status)">{{ row.status }}</td>
                      }
                      @if (isColVisible('loop_mode')) {
                        <td class="py-2 px-3 text-[#C084FC]">{{ row.loopMode }}</td>
                      }
                      @if (isColVisible('ack')) {
                        <td class="py-2 px-3" [class]="ackClass(row.ackState)">{{ row.ackState }}</td>
                      }
                      @if (isColVisible('attempts')) {
                        <td class="py-2 px-3 text-[#8F98AA]">{{ row.attempts }}</td>
                      }
                      @if (isColVisible('param_in')) {
                        <td class="py-2 px-3 text-[#38BDF8] max-w-[14rem] truncate">{{ row.paramIn }}</td>
                      }
                      @if (isColVisible('signal_out')) {
                        <td class="py-2 px-3 text-[#8F98AA] max-w-[16rem] truncate">{{ row.signalOut }}</td>
                      }
                      <td class="py-2 px-3 text-[#E5984B]">{{ compositeScore(row).toFixed(2) }}</td>
                      <td class="py-2 px-3 text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-1">
                          <button
                            type="button"
                            class="px-2 py-1 rounded bg-[#E5984B] text-[#0B0D12] font-semibold cursor-pointer"
                            (click)="triggerClip(row.rowId)"
                          >
                            Fire
                          </button>
                          <button
                            type="button"
                            class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#C084FC] cursor-pointer"
                            (click)="triggerClip(row.rowId, 'overdub')"
                          >
                            Overdub
                          </button>
                          <button
                            type="button"
                            class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#34D399] cursor-pointer"
                            (click)="ackTicket(row.rowId)"
                          >
                            ACK
                          </button>
                          <button
                            type="button"
                            class="px-2 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#8F98AA] cursor-pointer"
                            (click)="triggerClip(row.rowId, row.loopMode === 'muted' ? 'one_shot' : 'muted')"
                          >
                            {{ row.loopMode === 'muted' ? 'Unmute' : 'Mute' }}
                          </button>
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <!-- Row / Ticket Assign Composer -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
            <div class="text-xs font-semibold text-[#ECEEF2]">
              Assign / Mutate Ticket Row (assign#)
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 items-center">
              <input
                type="text"
                class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
                [value]="draftRowId()"
                (input)="draftRowId.set($any($event.target).value)"
                placeholder="Row ID (T-07)"
                aria-label="Draft Ticket Row ID"
              />
              <select
                class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
                [value]="draftAssignee()"
                (change)="draftAssignee.set($any($event.target).value)"
                aria-label="Draft Assignee"
              >
                @for (b of store.agentBindings(); track b.agentId) {
                  <option [value]="b.agentId">{{ b.agentId }} ({{ b.coreBinding }})</option>
                }
              </select>
              <input
                type="number"
                step="0.05"
                min="0"
                max="1"
                class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2] tabular-nums"
                [value]="draftWeight()"
                (input)="draftWeight.set(+$any($event.target).value)"
                placeholder="0.85"
                aria-label="Draft Weight"
              />
              <select
                class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
                [value]="draftLoopMode()"
                (change)="draftLoopMode.set($any($event.target).value)"
                aria-label="Draft Loop Mode"
              >
                <option value="one_shot">loop=one_shot</option>
                <option value="loop">loop=loop</option>
                <option value="overdub">loop=overdub</option>
                <option value="muted">loop=muted</option>
              </select>
              <input
                type="text"
                class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
                [value]="draftParamIn()"
                (input)="draftParamIn.set($any($event.target).value)"
                placeholder="param_in payload"
                aria-label="Draft Param Input"
              />
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] font-semibold text-xs hover:brightness-110 cursor-pointer whitespace-nowrap"
                (click)="assignDraftRow()"
              >
                Spool Row
              </button>
            </div>
          </div>

          <!-- Ticket Repeat-Scour & Disk Savefile Exposure Bar -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="flex flex-col gap-0.5">
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <span class="font-semibold text-[#ECEEF2]">Repeat-Scour &amp; Disk Savefile Exposure</span>
                  <span class="font-mono text-[#E5984B] tabular-nums">
                    {{ store.unackedCount() }} un-ACKed ticket(s)
                  </span>
                  @if (store.lastSpoolMeta(); as sp) {
                    <span class="font-mono text-[#34D399] tabular-nums">
                      {{ sp.filePath }} ({{ sp.bytes }} B · sha={{ sp.sha256.slice(0, 10) }})
                    </span>
                  }
                </div>
                <div class="text-[11px] font-mono text-[#8F98AA]">
                  {{ store.lastScourSummary() }}
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] font-semibold text-xs hover:brightness-110 cursor-pointer whitespace-nowrap"
                  (click)="scourTicketsNow()"
                >
                  Scour Un-ACKed Tickets
                </button>
                <button
                  type="button"
                  class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#38BDF8] hover:border-[#38BDF8] text-xs font-mono cursor-pointer whitespace-nowrap"
                  (click)="refreshSpoolSnapshot(true)"
                >
                  {{ showSpoolWire() ? 'Refresh .shit Spool' : 'Inspect .shit Spool' }}
                </button>
              </div>
            </div>

            <div class="text-[11px] font-mono text-[#8F98AA]">
              Active Projection Wire ($#!table#6.9):
            </div>
            <pre class="m-0 bg-[#12151E] border border-[#262C3B] rounded p-2.5 text-[11px] font-mono text-[#38BDF8] overflow-x-auto whitespace-pre-wrap break-all max-h-36">{{ store.renderedTableWire() }}</pre>

            @if (showSpoolWire() && spoolSnapshotWire()) {
              <div class="flex flex-col gap-1 pt-2 border-t border-[#1D2230]">
                <div class="flex items-center justify-between text-[11px] font-mono text-[#8F98AA]">
                  <span>Disk Savefile Snapshot (.ax_state/shitshow_spool.shit)</span>
                  <button
                    type="button"
                    class="text-[#8F98AA] hover:text-[#ECEEF2] cursor-pointer"
                    (click)="showSpoolWire.set(false)"
                  >
                    Hide
                  </button>
                </div>
                <pre class="m-0 bg-[#12151E] border border-[#262C3B] rounded p-2.5 text-[11px] font-mono text-[#34D399] overflow-x-auto whitespace-pre-wrap break-all max-h-44">{{ spoolSnapshotWire() }}</pre>
              </div>
            }
          </div>
        </div>
      </app-aimcp-skeleton>
    </div>
  `,
})
export class TableRouterModuleComponent implements OnInit {
  readonly store = inject(ShitWireService);
  readonly skel = viewChild<AimcpSkeletonComponent>('skel');

  readonly allColumns = ALL_COLUMNS;
  readonly viewMode = signal<BoardViewMode>('kanban90');
  readonly kanbanGroupField = signal<KanbanGroupField>('status');
  readonly newTableName = signal<string>('ops_grid');

  readonly draftRowId = signal<string>('T-07');
  readonly draftAssignee = signal<string>('PENNY');
  readonly draftWeight = signal<number>(0.85);
  readonly draftLoopMode = signal<LoopMode>('overdub');
  readonly draftParamIn = signal<string>('dsp_gain=0.92');

  readonly wWeight = signal<number>(0.5);
  readonly wStatus = signal<number>(0.25);
  readonly wAssignee = signal<number>(0.25);

  readonly showSpoolWire = signal<boolean>(false);
  readonly spoolSnapshotWire = signal<string>('');

  readonly visibleColSet = computed<Set<string>>(() => {
    const raw = this.store.activeTableMeta().visibleCols || '';
    return new Set(
      raw
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter(Boolean)
    );
  });

  readonly personColumns = computed<readonly PersonColumn[]>(() => {
    const bindings = this.store.agentBindings();
    const rows = this.store.signalTableRows();
    const seenIds = new Set<string>();
    const cols: PersonColumn[] = [];

    for (const b of bindings) {
      const upper = b.agentId.toUpperCase();
      seenIds.add(upper);
      cols.push({
        agentId: b.agentId,
        binding: b,
        rows: rows.filter((r) => r.assignee.toUpperCase() === upper),
      });
    }

    for (const r of rows) {
      const upper = r.assignee.toUpperCase();
      if (!seenIds.has(upper)) {
        seenIds.add(upper);
        cols.push({
          agentId: r.assignee,
          binding: null,
          rows: rows.filter((item) => item.assignee.toUpperCase() === upper),
        });
      }
    }

    return cols;
  });

  readonly kanbanLanes = computed<readonly KanbanLane[]>(() => {
    const rows = this.store.signalTableRows();
    const field = this.kanbanGroupField();

    const buckets = new Map<string, SignalRow[]>();
    if (field === 'status') {
      for (const s of ['QUEUED', 'RUNNING', 'LOOPING', 'DONE', 'MUTED']) {
        buckets.set(s, []);
      }
      for (const r of rows) {
        const list = buckets.get(r.status) ?? [];
        list.push(r);
        buckets.set(r.status, list);
      }
    } else if (field === 'loopMode') {
      for (const m of ['one_shot', 'loop', 'overdub', 'muted']) {
        buckets.set(m, []);
      }
      for (const r of rows) {
        const list = buckets.get(r.loopMode) ?? [];
        list.push(r);
        buckets.set(r.loopMode, list);
      }
    } else if (field === 'ackState') {
      for (const a of ['PENDING', 'RETRYING', 'ACKED']) {
        buckets.set(a, []);
      }
      for (const r of rows) {
        const list = buckets.get(r.ackState) ?? [];
        list.push(r);
        buckets.set(r.ackState, list);
      }
    } else {
      for (const band of ['HIGH (>=0.80)', 'MID (0.50-0.79)', 'LOW (<0.50)']) {
        buckets.set(band, []);
      }
      for (const r of rows) {
        const key =
          r.weight >= 0.8 ? 'HIGH (>=0.80)' : r.weight >= 0.5 ? 'MID (0.50-0.79)' : 'LOW (<0.50)';
        const list = buckets.get(key) ?? [];
        list.push(r);
        buckets.set(key, list);
      }
    }

    return Array.from(buckets.entries()).map(([key, list]) => ({
      key,
      label: key,
      rows: list,
    }));
  });

  ngOnInit(): void {
    void this.syncFromServer();
    void this.refreshSpoolSnapshot(false);
  }

  isColVisible(col: string): boolean {
    return this.visibleColSet().has(col.toLowerCase());
  }

  statusClass(status: string): string {
    if (status === 'DONE') return 'text-[#34D399] font-semibold';
    if (status === 'LOOPING' || status === 'RUNNING') return 'text-[#38BDF8] font-semibold';
    if (status === 'MUTED') return 'text-[#8F98AA]';
    return 'text-[#E5984B] font-semibold';
  }

  ackClass(ack: string): string {
    if (ack === 'ACKED') return 'text-[#34D399]';
    if (ack === 'RETRYING') return 'text-[#FB7185] font-semibold';
    return 'text-[#E5984B]';
  }

  private async syncFromServer(): Promise<void> {
    try {
      const res = await fetch('/api/ax/table');
      if (!res.ok) return;
      const data = await res.json();
      this.store.applyServerTablePayload(data);
    } catch {
      // Keep deterministic local signal router active
    }
  }

  private async dispatchVerbAndPersist(verb: string, argsWire: string): Promise<void> {
    this.skel()?.dispatchVerb(verb, argsWire);
    const frame = `${verb}#${argsWire}\u00a4`;
    try {
      const res = await fetch('/api/ax/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame, sessionId: 'u2ax-table-ui' }),
      });
      if (res.ok) {
        const data = await res.json();
        this.store.applyServerTablePayload(data);
        if (this.showSpoolWire()) {
          await this.refreshSpoolSnapshot(true);
        }
      }
    } catch {
      // Offline loopback already updated client signals
    }
  }

  selectTable(name: string): void {
    const clean = name.trim() || 'ops_grid';
    this.newTableName.set(clean);
    void this.dispatchVerbAndPersist('table_select', clean);
  }

  createOrSwitchTable(): void {
    const clean = this.newTableName().trim();
    if (!clean) return;
    void this.dispatchVerbAndPersist('table_select', clean);
  }

  toggleColumn(col: string): void {
    const current = new Set(this.visibleColSet());
    const lower = col.toLowerCase();
    if (current.has(lower)) {
      if (current.size <= 1) return; // keep at least one visible column
      current.delete(lower);
    } else {
      current.add(lower);
    }
    const ordered = ALL_COLUMNS.filter((c) => current.has(c));
    void this.dispatchVerbAndPersist('col_filter', ordered.join(','));
  }

  changeSort(sortByRaw: string): void {
    const sortBy = (sortByRaw as TableSortBy) || 'assignee';
    const weights = `weight=${this.wWeight().toFixed(2)},status=${this.wStatus().toFixed(2)},assignee=${this.wAssignee().toFixed(2)}`;
    void this.dispatchVerbAndPersist('weight_sort', `${weights}#${sortBy}`);
  }

  updateColWeights(ww: number, ws: number, wa: number): void {
    this.wWeight.set(ww);
    this.wStatus.set(ws);
    this.wAssignee.set(wa);
    const weights = `weight=${ww.toFixed(2)},status=${ws.toFixed(2)},assignee=${wa.toFixed(2)}`;
    void this.dispatchVerbAndPersist('weight_sort', `${weights}#${this.store.activeTableMeta().sortBy}`);
  }

  compositeScore(row: SignalRow): number {
    const statusScore =
      row.status === 'RUNNING' || row.status === 'LOOPING' ? 1.0 : row.status === 'QUEUED' ? 0.6 : 0.35;
    const assigneeScore = row.assignee === 'TERESA' || row.assignee === 'PENNY' ? 1.0 : 0.8;
    return row.weight * this.wWeight() + statusScore * this.wStatus() + assigneeScore * this.wAssignee();
  }

  reassignRow(row: SignalRow, newAssignee: string): void {
    void this.dispatchVerbAndPersist(
      'assign',
      `${row.rowId}#${newAssignee}#weight=${row.weight.toFixed(2)}#param_in=${packShitCell(row.paramIn)}#loop=${row.loopMode}`
    );
  }

  async setAgentThrottle(agentId: string, pct: number): Promise<void> {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    const frame = `agent_throttle#${agentId}#${clamped}\u00a4`;
    this.store.sendWire(frame);
    try {
      const res = await fetch('/api/ax/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame, sessionId: 'u2ax-throttle' }),
      });
      if (res.ok) {
        const data = await res.json();
        this.store.applyServerTablePayload(data);
      }
    } catch {
      // Handled in local store
    }
  }

  async setAllThrottles(pct: number): Promise<void> {
    for (const b of this.store.agentBindings()) {
      await this.setAgentThrottle(b.agentId, pct);
    }
  }

  triggerClip(rowId: string, overrideMode?: LoopMode): void {
    const args = overrideMode ? `${rowId}#${overrideMode}` : rowId;
    void this.dispatchVerbAndPersist('clip_trigger', args);
  }

  ackTicket(rowId: string): void {
    void this.dispatchVerbAndPersist('ticket_ack', rowId);
  }

  assignDraftRow(): void {
    const rowId = this.draftRowId().trim() || `T-${Date.now().toString().slice(-3)}`;
    const assignee = this.draftAssignee().trim() || 'AMY';
    const weight = Number.isFinite(this.draftWeight()) ? this.draftWeight() : 0.8;
    const mode = this.draftLoopMode();
    const paramIn = packShitCell(this.draftParamIn().trim() || 'noop');
    void this.dispatchVerbAndPersist(
      'assign',
      `${rowId}#${assignee}#weight=${weight.toFixed(2)}#param_in=${paramIn}#loop=${mode}`
    );
  }

  async scourTicketsNow(): Promise<void> {
    this.skel()?.dispatchVerb('ticket_scour', 'active');
    try {
      const res = await fetch('/api/ax/table/scour', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'u2ax-scour-btn' }),
      });
      if (res.ok) {
        const data = await res.json();
        this.store.applyServerTablePayload(data);
        if (this.showSpoolWire()) {
          await this.refreshSpoolSnapshot(true);
        }
      }
    } catch {
      // Loopback already updated client signals
    }
  }

  async refreshSpoolSnapshot(openPreview: boolean): Promise<void> {
    if (openPreview) {
      this.showSpoolWire.set(true);
    }
    try {
      const res = await fetch('/api/ax/spool');
      if (!res.ok) return;
      const data = (await res.json()) as {
        filePath: string;
        bytes: number;
        sha256: string;
        wire: string;
      };
      this.spoolSnapshotWire.set(data.wire);
      this.store.lastSpoolMeta.set({
        filePath: data.filePath,
        bytes: data.bytes,
        sha256: data.sha256,
      });
    } catch {
      // Ignore offline spool fetch failure
    }
  }
}
