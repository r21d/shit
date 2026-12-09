// R-PLANE: Root O-S-P-R Console Shell & Live Telemetry Wire Inspector
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';
import { WIRE_VERSION } from './o/aimcp.contracts';
import { PRegistry } from './p/P';
import { ShitWireService } from './r/shit-wire.service';

interface NavModule {
  readonly path: string;
  readonly label: string;
  readonly planeCode: string;
  readonly subtitle: string;
}

const NAV_MODULES: readonly NavModule[] = [
  { path: '/glass', label: 'Looking Glass', planeCode: 'R:inspect', subtitle: 'Parser · Invariants · AX API' },
  { path: '/table', label: 'Signal Table', planeCode: 'O:table', subtitle: '90° Kanban · DAW · Throttle' },
  { path: '/av', label: 'Visual & Dictateur', planeCode: 'O:av', subtitle: 'Camera · Share · Voice Pad' },
  { path: '/radio', label: 'ENDO / EXO Radio', planeCode: 'O:radio', subtitle: 'Knobs · 1400B MTU · Beacons' },
  { path: '/gate', label: 'Pre-Flight Gate', planeCode: 'O:gate', subtitle: '256B Triad · Sovereign Halt' },
  { path: '/pty', label: 'ConPTY Terminals', planeCode: 'O:pty', subtitle: 'VT100 Streams · Sessions' },
  { path: '/cores', label: 'JIT Compute Cores', planeCode: 'O:cores', subtitle: 'LuaJIT · R · Latency Gauges' },
  { path: '/culture', label: 'Ether Culture', planeCode: 'O:culture', subtitle: 'Notes · O-S-P-R Graph' },
  { path: '/protos', label: 'Proto Chains', planeCode: 'O:protos', subtitle: '0-Token Macros · Defs' },
];

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <div class="min-h-screen bg-[#0B0D12] text-[#ECEEF2] flex flex-col lg:flex-row">
      <!-- Left Navigation Rail -->
      <aside class="w-full lg:w-64 shrink-0 bg-[#10131B] border-b lg:border-b-0 lg:border-r border-[#262C3B] flex flex-col">
        <div class="px-5 py-4 border-b border-[#262C3B] flex items-center justify-between lg:block">
          <div class="flex items-center gap-2.5">
            <span class="px-2 py-0.5 rounded bg-[#261B14] border border-[#E5984B]/60 text-[#E5984B] font-mono text-xs font-bold">
              $#!&curren;
            </span>
            <div>
              <div class="text-sm font-semibold text-[#ECEEF2] tracking-tight">U2AX Looking Glass</div>
              <div class="text-[11px] font-mono text-[#8F98AA]">SHIT v{{ wireVersion }} · O-S-P-R</div>
            </div>
          </div>
          <button
            type="button"
            class="lg:hidden px-2.5 py-1 rounded border border-[#262C3B] text-xs font-mono text-[#ECEEF2] cursor-pointer"
            (click)="mobileNavOpen.set(!mobileNavOpen())"
          >
            {{ mobileNavOpen() ? 'Close' : 'Modules' }}
          </button>
        </div>

        <nav
          class="p-3 flex-1 flex-col gap-1"
          [class]="mobileNavOpen() ? 'flex' : 'hidden lg:flex'"
          aria-label="O-S-P-R Modules"
        >
          @for (item of navModules; track item.path) {
            <a
              [routerLink]="item.path"
              routerLinkActive="bg-[#181C27] border-[#E5984B]/60 text-[#ECEEF2]"
              [routerLinkActiveOptions]="{ exact: true }"
              (click)="mobileNavOpen.set(false)"
              class="px-3 py-2.5 rounded-lg border border-transparent hover:bg-[#151923] transition-colors flex flex-col gap-0.5 no-underline text-[#8F98AA]"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-medium text-[#ECEEF2]">{{ item.label }}</span>
                <span class="text-[11px] font-mono text-[#E5984B]">{{ item.planeCode }}</span>
              </div>
              <span class="text-[11px] text-[#8F98AA]">{{ item.subtitle }}</span>
            </a>
          }
        </nav>

        <!-- Plane & Discovery Links -->
        <div class="hidden lg:flex flex-col gap-2 p-4 border-t border-[#262C3B] text-xs">
          <div class="flex items-center justify-between text-[#8F98AA]">
            <span>P-Modalities</span>
            <span class="font-mono text-[#ECEEF2] tabular-nums">{{ pRegistry.availableModalities().length }} active</span>
          </div>
          <div class="flex items-center justify-between text-[#8F98AA]">
            <span>Outbound Queue</span>
            <span class="font-mono text-[#ECEEF2] tabular-nums">{{ store.queuedCount() }} / 128</span>
          </div>
          <div class="flex flex-wrap gap-x-2.5 gap-y-1 pt-2 border-t border-[#262C3B] font-mono text-[11px]">
            <a href="/SPEC.txt" target="_blank" rel="noopener" class="text-[#38BDF8] hover:underline">SPEC.txt</a>
            <a href="/BOOTSTRAP.shit" target="_blank" rel="noopener" class="text-[#38BDF8] hover:underline">BOOTSTRAP.shit</a>
            <a href="/api/ax/manifest" target="_blank" rel="noopener" class="text-[#38BDF8] hover:underline">manifest</a>
          </div>
        </div>
      </aside>

      <!-- Main Workspace -->
      <div class="flex-1 min-w-0 flex flex-col">
        <!-- Top Header Bar -->
        <header class="bg-[#10131B] border-b border-[#262C3B] px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <span class="text-[#8F98AA] font-mono">Workspace</span>
            <span class="text-[#8F98AA]" aria-hidden="true">/</span>
            <span class="font-semibold text-[#ECEEF2]">{{ activeModule().label }}</span>
            <span class="text-[#8F98AA]" aria-hidden="true">·</span>
            <span
              class="font-mono font-medium"
              [class]="store.validationReport().valid ? 'text-[#34D399]' : 'text-[#FB7185]'"
            >
              {{ store.validationReport().valid ? 'WIRE VALID' : 'WIRE INVALID' }}
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <input
              type="text"
              class="w-48 sm:w-56 bg-[#0B0D12] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
              [value]="wsUrl()"
              (input)="wsUrl.set($any($event.target).value)"
              placeholder="ws://127.0.0.1:24102"
              aria-label="WebSocket Transport URL"
            />
            @if (store.wsConnected()) {
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-[#181C27] border border-[#34D399]/50 text-[#34D399] text-xs font-mono cursor-pointer"
                (click)="store.disconnectRadio()"
              >
                Connected · Disconnect
              </button>
            } @else {
              <button
                type="button"
                class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-mono cursor-pointer"
                (click)="store.connectRadio(wsUrl(), true)"
              >
                {{ store.transportMode() === 'loopback' ? 'Loopback · Connect WS' : 'Connect WS' }}
              </button>
            }
            <button
              type="button"
              class="px-3 py-1.5 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-mono cursor-pointer"
              (click)="store.toggleOutlook()"
            >
              Outlook: {{ store.legibleOutlook() ? '1 · Matrix' : '0 · Raw Wire' }}
            </button>
          </div>
        </header>

        <!-- Active Capability Surface -->
        <main class="flex-1 p-5 flex flex-col gap-5 max-w-[1440px] w-full mx-auto">
          <router-outlet />

          <!-- Bottom Live Wire Frame & Telemetry Inspector -->
          <section class="bg-[#12151E] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2 text-xs">
                <span class="font-semibold text-[#ECEEF2]">Live Bus Telemetry</span>
                <span class="text-[#8F98AA]" aria-hidden="true">·</span>
                <span class="font-mono text-[#8F98AA] tabular-nums">
                  {{ store.validationReport().canonicalUtf8Bytes }} B ·
                  {{ store.projectedRows().length }} rows ·
                  EXO seq #{{ store.lastExoSeq() }}
                </span>
              </div>
              <span class="text-xs font-mono text-[#8F98AA]">
                Mode: {{ store.transportMode() }}
              </span>
            </div>

            @if (!store.legibleOutlook()) {
              <pre class="m-0 bg-[#0B0D12] border border-[#262C3B] rounded p-3 text-xs font-mono text-[#38BDF8] overflow-x-auto whitespace-pre-wrap break-all">{{ store.rawWireText() }}</pre>
            } @else {
              <div class="bg-[#0B0D12] border border-[#262C3B] rounded p-3 flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                @for (row of store.projectedRows(); track row.byteStart) {
                  <div class="flex items-baseline gap-2.5 text-xs font-mono">
                    <span class="text-[#8F98AA] w-12 shrink-0 tabular-nums">{{ row.byteStart }}B</span>
                    <span class="text-[#E5984B] w-8 shrink-0 tabular-nums">d{{ row.depth }}</span>
                    <span class="text-[#ECEEF2] break-all">{{ row.cells.join(' | ') }}</span>
                  </div>
                }
              </div>
            }

            @if (store.telemetryLog().length > 0) {
              <div class="flex flex-col gap-1 max-h-36 overflow-y-auto pt-2 border-t border-[#262C3B]">
                @for (entry of store.telemetryLog().slice(0, 8); track entry.id) {
                  <div class="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                    <span class="text-[#8F98AA] tabular-nums">{{ entry.timestamp }}</span>
                    <span
                      class="font-semibold w-16"
                      [class]="entry.direction === 'OUT'
                        ? 'text-[#E5984B]'
                        : entry.direction === 'LOOPBACK'
                          ? 'text-[#38BDF8]'
                          : 'text-[#34D399]'"
                    >
                      {{ entry.direction }}
                    </span>
                    <span [class]="entry.valid ? 'text-[#34D399]' : 'text-[#FB7185]'">
                      {{ entry.valid ? 'PASS' : 'FAIL' }}
                    </span>
                    <span class="text-[#8F98AA]">{{ entry.summary }}</span>
                    <code class="text-[#ECEEF2]/80 truncate max-w-md">{{ entry.frame }}</code>
                  </div>
                }
              </div>
            }
          </section>
        </main>

        <!-- Attribution Footer -->
        <footer class="px-5 py-3 border-t border-[#262C3B] text-xs text-[#8F98AA] flex flex-wrap items-center justify-between gap-2">
          <span>SHIT ($#!&curren;) v{{ wireVersion }} Executable AX Console · Copyright &copy; 2026 r21d (Apache-2.0)</span>
          <div class="flex items-center gap-3 font-mono">
            <a href="/NOTICE" target="_blank" rel="noopener" class="text-[#8F98AA] hover:text-[#ECEEF2]">NOTICE</a>
            <a href="/AGENTS.md" target="_blank" rel="noopener" class="text-[#8F98AA] hover:text-[#ECEEF2]">AGENTS.md</a>
            <a href="/api/ax/health" target="_blank" rel="noopener" class="text-[#E5984B] hover:underline">/api/ax/health</a>
          </div>
        </footer>
      </div>
    </div>
  `,
})
export class AppComponent implements OnInit {
  readonly store = inject(ShitWireService);
  readonly pRegistry = inject(PRegistry);
  private readonly router = inject(Router);

  readonly wireVersion = WIRE_VERSION;
  readonly navModules = NAV_MODULES;
  readonly wsUrl = signal<string>('ws://127.0.0.1:24102');
  readonly mobileNavOpen = signal<boolean>(false);
  readonly currentPath = signal<string>('/glass');

  readonly activeModule = computed(
    () =>
      NAV_MODULES.find((m) => this.currentPath().startsWith(m.path)) ??
      NAV_MODULES[0]
  );

  constructor() {
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe((ev) => {
        this.currentPath.set(ev.urlAfterRedirects || '/glass');
      });
  }

  ngOnInit(): void {
    void this.pRegistry.probeHardware();
    this.store.connectRadio(this.wsUrl(), false);
  }
}
