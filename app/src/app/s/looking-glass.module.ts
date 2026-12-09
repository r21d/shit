// S-PLANE: AX Looking Glass — Telemetry Parser, Schema Validator, O-S-P-R Grid & Conformance Verifier
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { type CapabilityId, AIMCP_CONTRACTS } from '../o/aimcp.contracts';
import { KNOWN_P_DOMAINS } from '../o/agent-scope';
import { packShitCell } from '../o/shit-pack.util';
import {
  type ConformanceSuiteReport,
  type ProtocolValidationReport,
  runBoundaryCleanup,
  validateProtocolPayload,
} from '../o/protocol-validator';
import { PRegistry } from '../p/P';
import { ShitWireService } from '../r/shit-wire.service';

interface WirePreset {
  readonly id: string;
  readonly label: string;
  readonly capability: CapabilityId | '';
  readonly payload: string;
}

const PRESETS: readonly WirePreset[] = [
  {
    id: 'bootstrap',
    label: 'Bootstrap 409B',
    capability: '',
    payload:
      '$shit#ver#!6.9\u00a4$shit#name#!Shorthand\u00b7Implicative\u00b7Text\u00a4$shit#boot#!1\u00a4$shit#delim#row#!%A4\u00a4$shit#delim#alias#!0x1E\u00a4$shit#delim#spc#!%B7\u00a4$shit#delim#nest#!@BYTES%21\u00a4$shit#delim#close#!%A4%21\u00a4$shit#rule#nl#!inert\u00a4$shit#rule#inline#!preferred\u00a4$shit#rule#depth#!leading\u00b7%23\u00a4$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40\u00a4$shit#ai#!no\u00b7fences#no\u00b7prose#reply\u00b7inline\u00b7shit\u00b7only#ack=ok\u00a4!',
  },
  {
    id: 'storm',
    label: 'Storm @37! Call',
    capability: '',
    payload:
      '$shit#ver#!6.9\u00a4$shit#codec#storm#!6.9\u00a4$sym#0#!fs.read\u00a4call#r1#0#@37!o:\u00a4#path#s:src/main.cs\u00a4#line#n:42\u00a4\u00a4!',
  },
  {
    id: 'preflight',
    label: 'Preflight Triad',
    capability: 'preflight_gate',
    payload: 'preflight#r1#P:ax_wire_core#O:codec_v6.9|S:luacore|P:sync#steps:2\u00a4',
  },
  {
    id: 'addr',
    label: 'Address Spans',
    capability: '',
    payload: 'cp#$!#etc#nginx#nginx.conf#!$!U:#backups#nginx.conf#!$!r21d@host01#!ok\u00a4',
  },
  {
    id: 'dirty',
    label: 'Dirty LLM Fence',
    capability: '',
    payload:
      'Sure, here is the frame:\n```shit\n$shit#ver#!6.9\u00a4$shit#wire#bytes#!28\u00a4status#ok\u00a4msg#hello world\u00a4!\n```\nThanks!',
  },
  {
    id: 'invalid_depth',
    label: 'Invalid Depth +2',
    capability: '',
    payload: 'a\u00a4##b\u00a4',
  },
];

@Component({
  selector: 'app-looking-glass-module',
  template: `
    <div class="flex flex-col gap-6">
      <!-- Top KPI Telemetry Strip -->
      <section class="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Protocol Validation Metrics">
        <div class="bg-[#12151E] border border-[#262C3B] rounded-lg p-4">
          <div class="text-xs text-[#8F98AA] mb-1">Schema Validation</div>
          <div
            class="text-lg font-semibold font-mono tabular-nums"
            [class]="localReport().valid ? 'text-[#34D399]' : 'text-[#FB7185]'"
          >
            {{ localReport().valid ? 'VALID' : 'INVALID' }}
          </div>
          <div class="text-xs text-[#8F98AA] mt-1 tabular-nums">
            {{ localReport().errors.length }} error(s) · {{ localReport().strict ? 'Strict' : 'Lenient' }}
          </div>
        </div>

        <div class="bg-[#12151E] border border-[#262C3B] rounded-lg p-4">
          <div class="text-xs text-[#8F98AA] mb-1">Canonical UTF-8 Bytes</div>
          <div class="text-lg font-semibold font-mono text-[#38BDF8] tabular-nums">
            {{ localReport().canonicalUtf8Bytes }} B
          </div>
          <div class="text-xs text-[#8F98AA] mt-1 tabular-nums">
            Raw {{ localReport().rawBytes }} B · Est. {{ localReport().estimatedBpeTokens }} tokens
          </div>
        </div>

        <div class="bg-[#12151E] border border-[#262C3B] rounded-lg p-4">
          <div class="text-xs text-[#8F98AA] mb-1">Parsed Shape</div>
          <div class="text-lg font-semibold font-mono text-[#ECEEF2] tabular-nums">
            {{ localReport().rowCount }} rows · depth {{ localReport().maxDepth }}
          </div>
          <div class="text-xs text-[#8F98AA] mt-1 font-mono">
            codec={{ localReport().codec }} · v{{ localReport().version }}
          </div>
        </div>

        <div class="bg-[#12151E] border border-[#262C3B] rounded-lg p-4">
          <div class="text-xs text-[#8F98AA] mb-1">Conformance Suite</div>
          <div class="text-lg font-semibold font-mono text-[#E5984B] tabular-nums">
            @if (conformance(); as c) {
              {{ c.passed }} / {{ c.total }} PASS
            } @else {
              Pending
            }
          </div>
          <div class="text-xs text-[#8F98AA] mt-1 tabular-nums">
            @if (conformance(); as c) {
              {{ c.failed }} failed · {{ c.durationMs }} ms
            } @else {
              Run vectors via /api/ax/conformance
            }
          </div>
        </div>
      </section>

      <!-- Live Protocol Parser, Validator & Boundary Sanitizer -->
      <section class="bg-[#12151E] border border-[#262C3B] rounded-lg p-5 flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262C3B]">
          <div>
            <h2 class="text-base font-semibold text-[#ECEEF2] m-0">
              Telemetry Parser &amp; Contract Validator
            </h2>
            <p class="text-xs text-[#8F98AA] mt-0.5 m-0">
              Executable SHIT v6.9 parser, O-contract MTU gate, and boundary sanitizer for incoming agents
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <select
              class="bg-[#0B0D12] border border-[#262C3B] text-[#ECEEF2] text-xs font-mono rounded px-2.5 py-1.5"
              [value]="selectedCapability()"
              (change)="selectedCapability.set($any($event.target).value)"
              aria-label="Target O-Contract Capability"
            >
              <option value="">Contract: Core Wire</option>
              @for (cap of capabilityList; track cap.id) {
                <option [value]="cap.id">O:{{ cap.id }} (&le;{{ cap.maxFrameBytes }}B)</option>
              }
            </select>

            <button
              type="button"
              class="px-3 py-1.5 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              [class]="strictMode()
                ? 'bg-[#181C27] border-[#38BDF8] text-[#38BDF8]'
                : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA]'"
              (click)="strictMode.set(!strictMode())"
            >
              Strict: {{ strictMode() ? 'ON' : 'OFF' }}
            </button>
          </div>
        </div>

        <!-- Preset Selector Strip -->
        <div class="flex flex-wrap items-center gap-2">
          @for (p of presets; track p.id) {
            <button
              type="button"
              class="px-2.5 py-1 text-xs font-mono rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              [class]="activePresetId() === p.id
                ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA] hover:text-[#ECEEF2]'"
              (click)="loadPreset(p)"
            >
              {{ p.label }}
            </button>
          }
        </div>

        <!-- Dual Input + Validation State Grid -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div class="flex flex-col gap-2">
            <div class="flex items-center justify-between text-xs text-[#8F98AA]">
              <span>Incoming Wire or Dirty Agent Output</span>
              <span class="font-mono tabular-nums">{{ inputWire().length }} chars</span>
            </div>
            <textarea
              rows="6"
              class="w-full bg-[#0B0D12] border border-[#262C3B] rounded-md p-3 text-xs font-mono text-[#ECEEF2] focus:outline-none focus:border-[#E5984B]"
              [value]="inputWire()"
              (input)="inputWire.set($any($event.target).value)"
              spellcheck="false"
              aria-label="Wire Input Payload"
            ></textarea>
            <div class="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                class="px-3.5 py-1.5 text-xs font-medium rounded bg-[#E5984B] text-[#0B0D12] hover:brightness-110 transition whitespace-nowrap shrink-0 cursor-pointer"
                (click)="verifyWithServer()"
              >
                Verify via Endpoint
              </button>
              <button
                type="button"
                class="px-3.5 py-1.5 text-xs font-medium rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] transition whitespace-nowrap shrink-0 cursor-pointer"
                (click)="sanitizeInput()"
              >
                Sanitize Boundary
              </button>
              <button
                type="button"
                class="px-3.5 py-1.5 text-xs font-medium rounded bg-[#181C27] border border-[#262C3B] text-[#38BDF8] hover:border-[#38BDF8] transition whitespace-nowrap shrink-0 cursor-pointer"
                (click)="pushToBus()"
              >
                Push to Wire Bus
              </button>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <div class="flex items-center justify-between text-xs text-[#8F98AA]">
              <span>Protocol Invariant States</span>
              @if (apiAuditNote()) {
                <span class="font-mono text-[#38BDF8]">{{ apiAuditNote() }}</span>
              }
            </div>

            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-md p-3 flex flex-col gap-2 min-h-[146px]">
              @for (inv of localReport().invariants; track inv.id) {
                <div class="flex items-start justify-between gap-3 text-xs py-1 border-b border-[#191E2A] last:border-b-0">
                  <div>
                    <span class="font-medium text-[#ECEEF2]">{{ inv.label }}</span>
                    <div class="text-[#8F98AA] font-mono mt-0.5 break-all">{{ inv.detail }}</div>
                  </div>
                  <span
                    class="font-mono font-semibold whitespace-nowrap shrink-0"
                    [class]="inv.passed ? 'text-[#34D399]' : 'text-[#FB7185]'"
                  >
                    {{ inv.passed ? 'PASS' : 'FAIL' }}
                  </span>
                </div>
              }

              @if (localReport().errors.length > 0) {
                <div class="mt-1 p-2 rounded bg-[#1A1014] border border-[#4C1D24] text-xs font-mono text-[#FB7185]">
                  @for (err of localReport().errors; track $index) {
                    <div>{{ err }}</div>
                  }
                </div>
              }
            </div>
          </div>
        </div>

        <!-- Parsed Rows & Byte Hex X-Ray -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-md p-3">
            <div class="flex items-center justify-between text-xs text-[#8F98AA] mb-2">
              <span>Decoded Directives &amp; Rows ({{ localReport().directiveCount }} dir · {{ localReport().rowCount }} rows)</span>
              <span class="font-mono">closedInline={{ localReport().closedInline }}</span>
            </div>
            <div class="max-h-48 overflow-y-auto flex flex-col gap-1.5 font-mono text-xs">
              @for (d of localReport().directives; track $index) {
                <div class="text-[#C084FC] break-all">
                  {{ d.root }}{{ d.context.length ? '#' + d.context.join('#') : '' }}#!{{ d.values.join('#') }}
                </div>
              }
              @for (r of localReport().rows; track $index) {
                <div class="text-[#ECEEF2] break-all" [style.padding-left.rem]="r.depth * 0.85">
                  <span class="text-[#8F98AA]">d{{ r.depth }}:</span>
                  @for (c of r.cells; track $index) {
                    <span class="text-[#38BDF8]">{{ c.isOpaque ? '@' + c.value : c.value }}</span>
                    @if (!$last) {
                      <span class="text-[#8F98AA]"> | </span>
                    }
                  }
                </div>
              } @empty {
                @if (localReport().directives.length === 0) {
                  <div class="text-[#8F98AA]">No parsed rows.</div>
                }
              }
            </div>
          </div>

          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-md p-3">
            <div class="flex items-center justify-between text-xs text-[#8F98AA] mb-2">
              <span>Canonical UTF-8 Hex X-Ray (first 192 B)</span>
              <span class="font-mono">cyan=sep · violet=# · copper=· · green=@/!</span>
            </div>
            <div class="flex flex-wrap gap-1 max-h-48 overflow-y-auto font-mono text-[11px] tabular-nums">
              @for (tok of localReport().hexBytes; track $index) {
                <span
                  class="px-1 py-0.5 rounded border"
                  [title]="tok.ascii"
                  [class]="tok.kind === 'sep'
                    ? 'bg-[#0C2534] border-[#38BDF8]/40 text-[#38BDF8]'
                    : tok.kind === 'col'
                    ? 'bg-[#211535] border-[#C084FC]/40 text-[#C084FC]'
                    : tok.kind === 'dot'
                    ? 'bg-[#2A1B10] border-[#E5984B]/40 text-[#E5984B]'
                    : tok.kind === 'op'
                    ? 'bg-[#0E2920] border-[#34D399]/40 text-[#34D399]'
                    : tok.kind === 'dir'
                    ? 'bg-[#2A131A] border-[#FB7185]/40 text-[#FB7185]'
                    : 'bg-[#12151E] border-[#262C3B] text-[#8F98AA]'"
                >
                  {{ tok.hex }}
                </span>
              }
            </div>
          </div>
        </div>
      </section>

      <!-- O-S-P-R Parameter Grid & Hardware I/O Probe -->
      <section class="bg-[#12151E] border border-[#262C3B] rounded-lg p-5 flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262C3B]">
          <div>
            <h2 class="text-base font-semibold text-[#ECEEF2] m-0">
              O-S-P-R Parameter Grid &amp; Hardware Modalities
            </h2>
            <p class="text-xs text-[#8F98AA] mt-0.5 m-0">
              {{ pRegistry.lastProbeStatus() }}
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="px-3 py-1.5 text-xs font-medium rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] whitespace-nowrap shrink-0 cursor-pointer"
              (click)="pRegistry.probeHardware()"
            >
              Probe Hardware
            </button>
            <button
              type="button"
              class="px-3 py-1.5 text-xs font-medium rounded bg-[#E5984B] text-[#0B0D12] hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer"
              (click)="dispatchParamGrid()"
            >
              Emit param_grid
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          @for (cell of pRegistry.paramGrid(); track cell.key) {
            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-md p-3 flex flex-col gap-2">
              <div class="flex items-center justify-between text-xs">
                <span class="font-mono font-semibold text-[#E5984B]">{{ cell.key }}</span>
                <span class="font-mono text-[#8F98AA]">{{ cell.widget }} · {{ cell.mcpWorker }}</span>
              </div>
              <input
                type="text"
                class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
                [value]="cell.value"
                (input)="pRegistry.mutateParam(cell.key, $any($event.target).value)"
                [attr.aria-label]="'Parameter ' + cell.key"
              />
            </div>
          }
        </div>

        <div class="bg-[#0B0D12] border border-[#262C3B] rounded-md px-3 py-2 text-xs font-mono text-[#38BDF8] break-all">
          {{ pRegistry.compiledGridWire() }}
        </div>
      </section>

      <!-- 6-Gal Sovereign Fleet Scope Registry & Agent Dispatch -->
      <section class="bg-[#12151E] border border-[#262C3B] rounded-lg p-5 flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262C3B]">
          <div>
            <h2 class="text-base font-semibold text-[#ECEEF2] m-0">
              Agent Scope Registry &amp; Fleet Routing (agent_scope# · param_grid#)
            </h2>
            <p class="text-xs text-[#8F98AA] mt-0.5 m-0">
              Binds agent P-domains and routes key=value&#64;worker cells to ConPTY, JIT cores, or fleet agents
            </p>
          </div>
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-medium rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] whitespace-nowrap shrink-0 cursor-pointer"
            (click)="refreshScopesFromServer()"
          >
            Sync /api/ax/scopes
          </button>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          @for (b of store.agentBindings(); track b.agentId) {
            <div class="bg-[#0B0D12] border border-[#262C3B] rounded-md px-3 py-2.5 flex flex-col gap-1 text-xs font-mono">
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-[#E5984B]">{{ b.agentId }}</span>
                <span class="text-[#34D399]">core={{ b.coreBinding }}</span>
              </div>
              <div class="text-[#38BDF8]">P:{{ b.pDomain }}</div>
              <div class="text-[#8F98AA] truncate">resp={{ b.responsibility }}</div>
            </div>
          }
        </div>

        <div class="grid grid-cols-1 md:grid-cols-5 gap-2 items-center bg-[#0B0D12] border border-[#262C3B] rounded-md p-3">
          <input
            type="text"
            class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
            [value]="scopeAgentId()"
            (input)="scopeAgentId.set($any($event.target).value)"
            placeholder="Agent ID (AMY)"
            aria-label="Scope Agent ID"
          />
          <select
            class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
            [value]="scopeDomain()"
            (change)="scopeDomain.set($any($event.target).value)"
            aria-label="Scope P Domain"
          >
            @for (dom of knownPDomains; track dom) {
              <option [value]="dom">P:{{ dom }}</option>
            }
          </select>
          <input
            type="text"
            class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
            [value]="scopeResp()"
            (input)="scopeResp.set($any($event.target).value)"
            placeholder="responsibility"
            aria-label="Scope Responsibility"
          />
          <input
            type="text"
            class="bg-[#12151E] border border-[#262C3B] rounded px-2.5 py-1.5 text-xs font-mono text-[#ECEEF2]"
            [value]="scopeCore()"
            (input)="scopeCore.set($any($event.target).value)"
            placeholder="core (luacore)"
            aria-label="Scope Core Binding"
          />
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-semibold rounded bg-[#E5984B] text-[#0B0D12] hover:brightness-110 whitespace-nowrap cursor-pointer"
            (click)="bindAgentScope()"
          >
            Bind agent_scope#
          </button>
        </div>

        @if (scopeDispatchNote()) {
          <div class="text-xs font-mono text-[#34D399]">{{ scopeDispatchNote() }}</div>
        }
      </section>

      <!-- Executable Conformance & Verifiable Agent Endpoints -->
      <section class="bg-[#12151E] border border-[#262C3B] rounded-lg p-5 flex flex-col gap-4">
        <div class="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#262C3B]">
          <div>
            <h2 class="text-base font-semibold text-[#ECEEF2] m-0">
              Verifiable Agent Endpoints &amp; Conformance Runner
            </h2>
            <p class="text-xs text-[#8F98AA] mt-0.5 m-0">
              Executes conformance/vectors.json and conformance/storm_vectors.json on the server codec
            </p>
          </div>
          <button
            type="button"
            class="px-3.5 py-1.5 text-xs font-medium rounded bg-[#E5984B] text-[#0B0D12] hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer"
            (click)="runConformance()"
          >
            {{ loadingConformance() ? 'Running Vectors...' : 'Run Conformance Suite' }}
          </button>
        </div>

        <!-- Endpoint Reference Table -->
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs font-mono">
            <thead>
              <tr class="border-b border-[#262C3B] text-[#8F98AA]">
                <th class="py-2 pr-4 font-medium">Method</th>
                <th class="py-2 pr-4 font-medium">Endpoint</th>
                <th class="py-2 pr-4 font-medium">Contract Role</th>
                <th class="py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#1A1F2B]">
              @for (ep of endpoints; track ep.path) {
                <tr class="hover:bg-[#181C27]/50">
                  <td class="py-2.5 pr-4 text-[#E5984B]">{{ ep.method }}</td>
                  <td class="py-2.5 pr-4 text-[#38BDF8]">{{ ep.path }}</td>
                  <td class="py-2.5 pr-4 text-[#ECEEF2] font-sans">{{ ep.desc }}</td>
                  <td class="py-2.5 text-right">
                    <button
                      type="button"
                      class="px-2.5 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] cursor-pointer whitespace-nowrap"
                      (click)="probeEndpoint(ep.path, ep.method)"
                    >
                      Test
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        @if (endpointOutput()) {
          <pre class="bg-[#0B0D12] border border-[#262C3B] rounded-md p-3 text-xs font-mono text-[#38BDF8] overflow-x-auto max-h-48 m-0">{{ endpointOutput() }}</pre>
        }

        @if (conformance(); as suite) {
          <div class="overflow-x-auto border-t border-[#262C3B] pt-3">
            <table class="w-full text-left border-collapse text-xs font-mono tabular-nums">
              <thead>
                <tr class="border-b border-[#262C3B] text-[#8F98AA]">
                  <th class="py-2 pr-4 font-medium">Group</th>
                  <th class="py-2 pr-4 font-medium">Vector ID</th>
                  <th class="py-2 pr-4 font-medium">Result</th>
                  <th class="py-2 font-medium">Verification Detail</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-[#1A1F2B]">
                @for (vec of suite.results; track vec.id) {
                  <tr>
                    <td class="py-2 pr-4 text-[#8F98AA]">{{ vec.group }}</td>
                    <td class="py-2 pr-4 text-[#ECEEF2]">{{ vec.id }}</td>
                    <td
                      class="py-2 pr-4 font-semibold"
                      [class]="vec.passed ? 'text-[#34D399]' : 'text-[#FB7185]'"
                    >
                      {{ vec.passed ? 'PASS' : 'FAIL' }}
                    </td>
                    <td class="py-2 text-[#8F98AA]">{{ vec.detail }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
    </div>
  `,
})
export class LookingGlassModuleComponent implements OnInit {
  readonly store = inject(ShitWireService);
  readonly pRegistry = inject(PRegistry);

  readonly presets = PRESETS;
  readonly capabilityList = Object.values(AIMCP_CONTRACTS);
  readonly knownPDomains = KNOWN_P_DOMAINS;

  readonly scopeAgentId = signal<string>('AMY');
  readonly scopeDomain = signal<string>('ax_wire_core');
  readonly scopeResp = signal<string>('route_and_verify');
  readonly scopeCore = signal<string>('luacore');
  readonly scopeDispatchNote = signal<string>('');

  readonly activePresetId = signal<string>('storm');
  readonly inputWire = signal<string>(PRESETS[1].payload);
  readonly strictMode = signal<boolean>(true);
  readonly selectedCapability = signal<CapabilityId | ''>('');
  readonly apiAuditNote = signal<string>('');
  readonly endpointOutput = signal<string>('');
  readonly loadingConformance = signal<boolean>(false);
  readonly conformance = signal<ConformanceSuiteReport | null>(null);

  readonly endpoints = [
    { method: 'GET', path: '/api/ax/manifest', desc: 'Machine-readable O-S-P-R contracts & route registry (?format=shit supported)' },
    { method: 'GET', path: '/api/ax/scopes', desc: 'Live 6-agent fleet scope bindings, throttle rates, param_grid state & O-S-P-R edges' },
    { method: 'GET', path: '/api/ax/table', desc: 'Single-active-table projection rows, visible columns, and $#!table#6.9 wire' },
    { method: 'POST', path: '/api/ax/table/scour', desc: 'Scours and repeats un-ACKed tickets while honoring per-agent throttling' },
    { method: 'GET', path: '/api/ax/spool', desc: 'Disk savefile (.ax_state/shitshow_spool.shit) readable by x86 binary, terminal, or IDE' },
    { method: 'GET', path: '/api/ax/visuals', desc: 'Recent SHA-256 verified camera/screenshare visual beacons (?format=shit)' },
    { method: 'POST', path: '/api/ax/dispatch', desc: 'Routes agent_scope#, agent_throttle#, param_grid#, visual_beacon#, and table_router verbs' },
    { method: 'POST', path: '/api/ax/validate', desc: 'Strict SHIT v6.9 schema, depth-stack & capability ceiling validator' },
    { method: 'POST', path: '/api/ax/sanitize', desc: 'Boundary cleanup: strips LLM fences, fixes spaces, recalculates @<N>! bytes' },
    { method: 'GET', path: '/api/ax/conformance', desc: 'Executes conformance/vectors.json & storm_vectors.json live' },
    { method: 'GET', path: '/SPEC.txt', desc: 'Normative SHIT-SPEC-6.9 specification text' },
    { method: 'GET', path: '/BOOTSTRAP.shit', desc: 'Canonical 409-byte zero-whitespace agent bootstrap seed' },
  ] as const;

  readonly localReport = computed<ProtocolValidationReport>(() =>
    validateProtocolPayload(this.inputWire(), {
      strict: this.strictMode(),
      capabilityId: this.selectedCapability() || null,
    })
  );

  ngOnInit(): void {
    void this.runConformance();
  }

  loadPreset(p: WirePreset): void {
    this.activePresetId.set(p.id);
    this.inputWire.set(p.payload);
    this.selectedCapability.set(p.capability);
    this.apiAuditNote.set('');
  }

  async verifyWithServer(): Promise<void> {
    this.apiAuditNote.set('Verifying...');
    try {
      const resp = await fetch('/api/ax/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wire: this.inputWire(),
          strict: this.strictMode(),
          capability: this.selectedCapability() || undefined,
        }),
      });
      const data = (await resp.json()) as { valid: boolean; sha256?: string; canonicalUtf8Bytes?: number; errors?: string[] };
      const sha = data.sha256 ? data.sha256.slice(0, 12) : 'n/a';
      this.apiAuditNote.set(
        data.valid
          ? `HTTP ${resp.status} PASS · sha256=${sha}`
          : `HTTP ${resp.status} FAIL · ${data.errors?.[0] ?? 'invalid'}`
      );
    } catch (err) {
      this.apiAuditNote.set(`Endpoint error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async sanitizeInput(): Promise<void> {
    try {
      const resp = await fetch('/api/ax/sanitize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw: this.inputWire() }),
      });
      const data = (await resp.json()) as {
        sanitizedWire: string;
        originalBytes: number;
        sanitizedBytes: number;
        inputSha256: string;
      };
      this.inputWire.set(data.sanitizedWire);
      this.apiAuditNote.set(
        `Sanitized ${data.originalBytes}B -> ${data.sanitizedBytes}B · in_sha=${data.inputSha256.slice(0, 10)}`
      );
    } catch {
      const local = runBoundaryCleanup(this.inputWire());
      this.inputWire.set(local.sanitizedWire);
      this.apiAuditNote.set(`Sanitized locally (${local.originalBytes}B -> ${local.sanitizedBytes}B)`);
    }
  }

  pushToBus(): void {
    this.store.ingestWire(this.inputWire());
    this.apiAuditNote.set('Pushed frame to active R-plane wire bus');
  }

  async dispatchParamGrid(): Promise<void> {
    const wire = this.pRegistry.compiledGridWire();
    this.store.sendWire(wire);
    this.inputWire.set(wire);
    try {
      const resp = await fetch('/api/ax/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame: wire, sessionId: 'u2ax-grid' }),
      });
      const data = (await resp.json()) as { ackFrame?: string };
      this.apiAuditNote.set(`Dispatched param_grid -> ${data.ackFrame ?? 'ok'}`);
    } catch {
      this.apiAuditNote.set('Dispatched param_grid mutation locally');
    }
  }

  async bindAgentScope(): Promise<void> {
    const id = this.scopeAgentId().trim() || 'AMY';
    const dom = this.scopeDomain().trim() || 'ax_wire_core';
    const resp = packShitCell(this.scopeResp().trim() || 'route_and_verify');
    const core = this.scopeCore().trim();
    const frame = core
      ? `agent_scope#${id}#P:${dom}#resp=${resp}#core=${core}\u00a4`
      : `agent_scope#${id}#P:${dom}#resp=${resp}\u00a4`;

    this.store.sendWire(frame);
    try {
      const res = await fetch('/api/ax/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame, sessionId: 'u2ax-scope' }),
      });
      const data = (await res.json()) as { ackFrame?: string; valid?: boolean };
      this.scopeDispatchNote.set(data.ackFrame ?? (data.valid ? 'Scope bound' : 'Rejected'));
    } catch {
      this.scopeDispatchNote.set(`Dispatched locally: ${frame}`);
    }
  }

  async refreshScopesFromServer(): Promise<void> {
    try {
      const res = await fetch('/api/ax/scopes');
      const data = (await res.json()) as { bindings?: Array<{ agentId: string; pDomain: string; coreBinding: string }> };
      this.scopeDispatchNote.set(`Synced ${data.bindings?.length ?? 0} fleet scope binding(s) from /api/ax/scopes`);
    } catch (err) {
      this.scopeDispatchNote.set(`Scope sync error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async runConformance(): Promise<void> {
    this.loadingConformance.set(true);
    try {
      const resp = await fetch('/api/ax/conformance');
      const data = (await resp.json()) as ConformanceSuiteReport;
      this.conformance.set(data);
    } catch (err) {
      this.apiAuditNote.set(`Conformance fetch error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.loadingConformance.set(false);
    }
  }

  async probeEndpoint(path: string, method: string): Promise<void> {
    try {
      const payloadBody = path.includes('sanitize')
        ? { raw: this.inputWire() }
        : path.includes('scour')
          ? { sessionId: 'u2ax-probe' }
          : path.includes('dispatch')
            ? { frame: this.pRegistry.compiledGridWire(), sessionId: 'u2ax-probe' }
            : { wire: this.inputWire(), strict: this.strictMode() };
      const resp =
        method === 'POST'
          ? await fetch(path, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payloadBody),
            })
          : await fetch(path);
      const text = await resp.text();
      this.endpointOutput.set(text.length > 1800 ? `${text.slice(0, 1800)}\n... (truncated)` : text);
    } catch (err) {
      this.endpointOutput.set(`Error probing ${path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
