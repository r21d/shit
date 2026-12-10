// S-PLANE: ConPTY Multi-Session Terminal Multiplexer
import {
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
  effect,
  signal,
  viewChild,
} from '@angular/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { AimcpSkeletonComponent } from './module-skeleton.component';
import { packShitCell } from '../o/shit-pack.util';

@Component({
  selector: 'app-conpty-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <app-aimcp-skeleton #skel capability="conpty_host" stage="S2_BESPOKE">
      <div class="flex flex-col gap-3.5">
        <!-- Session Spawn Bar -->
        <div class="flex flex-wrap items-center gap-2 bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3">
          <input
            type="text"
            class="w-32 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="newSessionId()"
            (input)="newSessionId.set($any($event.target).value)"
            placeholder="pwsh-ax"
            aria-label="Session ID"
          />
          <input
            type="text"
            class="w-52 bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="newCmd()"
            (input)="newCmd.set($any($event.target).value)"
            placeholder="pwsh.exe -NoLogo -NoProfile"
            aria-label="Command Line"
          />
          <input
            type="text"
            class="flex-1 min-w-[180px] bg-[#12151E] border border-[#262C3B] text-[#ECEEF2] rounded px-2.5 py-1.5 text-xs font-mono"
            [value]="newCwd()"
            (input)="newCwd.set($any($event.target).value)"
            placeholder="Working directory (default: repo root)"
            aria-label="Working Directory"
          />
          <button
            type="button"
            class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] text-xs font-semibold hover:brightness-110 whitespace-nowrap shrink-0 cursor-pointer"
            (click)="spawnSession()"
          >
            Spawn Session
          </button>
        </div>

        <!-- Active Session Tabs & Resize Readout -->
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Active ConPTY Sessions">
            @for (sid of sessions(); track sid) {
              <div
                class="inline-flex items-center rounded border text-xs font-mono overflow-hidden"
                [class]="activeSession() === sid
                  ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                  : 'bg-[#0B0D12] border-[#262C3B] text-[#8F98AA]'"
              >
                <button
                  type="button"
                  class="px-2.5 py-1 bg-transparent border-0 text-inherit cursor-pointer"
                  (click)="selectSession(sid)"
                >
                  pty.{{ sid }}
                </button>
                <button
                  type="button"
                  class="px-2 py-1 bg-transparent border-l border-[#262C3B] text-[#FB7185] cursor-pointer"
                  title="Stop ConPTY"
                  (click)="stopSession(sid)"
                >
                  &times;
                </button>
              </div>
            }
          </div>

          <div class="flex items-center gap-3">
            <span class="text-xs font-mono text-[#8F98AA] tabular-nums">{{ cols() }} &times; {{ rows() }}</span>
            <button
              type="button"
              class="px-2.5 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B] text-xs font-medium cursor-pointer"
              (click)="clearActive()"
            >
              Clear
            </button>
          </div>
        </div>

        <!-- Live xterm.js Viewport -->
        <div
          #xtermHost
          class="h-[340px] w-full bg-[#08090C] border border-[#262C3B] rounded-lg p-2 overflow-hidden"
          aria-label="ConPTY VT100 Terminal"
        ></div>
      </div>
    </app-aimcp-skeleton>
  `,
})
export class ConPtyModuleComponent implements OnDestroy {
  readonly skel = viewChild.required<AimcpSkeletonComponent>('skel');
  private readonly xtermHost = viewChild.required<ElementRef<HTMLDivElement>>('xtermHost');

  readonly newSessionId = signal<string>('pwsh-ax');
  readonly newCmd = signal<string>('pwsh.exe -NoLogo -NoProfile');
  // Empty = the server's repo root.
  readonly newCwd = signal<string>('');

  readonly sessions = signal<readonly string[]>([]);
  readonly activeSession = signal<string>('pwsh-ax');
  readonly cols = signal<number>(120);
  readonly rows = signal<number>(24);

  private readonly scrollback = new Map<string, string>();
  private term: Terminal | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor() {
    afterNextRender(() => {
      const term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        convertEol: false,
        scrollback: 5000,
        theme: {
          background: '#08090C',
          foreground: '#ECEEF2',
          cursor: '#E5984B',
          selectionBackground: 'rgba(229, 152, 75, 0.25)',
        },
      });

      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);
      term.open(this.xtermHost().nativeElement);
      fitAddon.fit();

      this.cols.set(term.cols);
      this.rows.set(term.rows);

      term.onData((vtInput) => {
        const sid = this.activeSession();
        this.skel().dispatchVerb('pty_in', `${sid}#${packShitCell(vtInput)}`);
      });

      term.onResize(({ cols, rows }) => {
        this.cols.set(cols);
        this.rows.set(rows);
        this.skel().dispatchVerb('pty_resize', `${this.activeSession()}#${cols}#${rows}`);
      });

      this.resizeObserver = new ResizeObserver(() => fitAddon.fit());
      this.resizeObserver.observe(this.xtermHost().nativeElement);

      this.term = term;
      term.writeln(`\x1b[33m[O:conpty_host]\x1b[0m Attached to \x1b[36mpty.${this.activeSession()}\x1b[0m`);
    });

    // Server notices for sessions: gate refusals, starts and exits land in the terminal itself.
    effect(() => {
      const raw = this.skel().store.rawWireText();
      if (!raw || !this.term) return;
      for (const row of raw.split('¤')) {
        const cells = row.split('#');
        if (cells[0] === 'ctl' && cells[2] === 'HALT' && cells[4]?.startsWith('pty_spawn')) {
          this.term.writeln(`\r\n\x1b[31m[O:preflight_gate]\x1b[0m ${cells[3]}: arm the gate on /d/gate (Pre-Flight Gate), then Spawn Session again.`);
        } else if (cells[0] === 'ctl' && cells[3] === 'NO_SUCH_PTY') {
          this.term.writeln(`\r\n\x1b[33m[O:conpty_host]\x1b[0m pty.${cells[4]} is not running. Spawn it first.`);
        } else if (cells[0] === 'pty_started' && cells[1] === this.activeSession()) {
          this.term.writeln(`\x1b[32m[O:conpty_host]\x1b[0m pty.${cells[1]} ${cells[2]}${cells[5] === 'reattached' ? ' (re-attached)' : ''}`);
        } else if (cells[0] === 'pty_stopped') {
          if (cells[1] === this.activeSession()) this.term.writeln(`\r\n\x1b[33m[O:conpty_host]\x1b[0m pty.${cells[1]} exited (${cells[2]})`);
          this.sessions.update((list) => list.filter((s) => s !== cells[1]));
        }
      }
    });

    effect(() => {
      const chunk = this.skel().store.ptyChunk();
      if (!chunk) return;

      if (!this.sessions().includes(chunk.sessionId)) {
        this.sessions.update((list) => [...list, chunk.sessionId]);
      }

      const prev = this.scrollback.get(chunk.sessionId) ?? '';
      this.scrollback.set(chunk.sessionId, (prev + chunk.data).slice(-131072));

      if (chunk.sessionId === this.activeSession() && this.term) {
        this.term.write(chunk.data);
      }
    });
  }

  selectSession(sessionId: string): void {
    this.activeSession.set(sessionId);
    if (!this.term) return;
    this.term.reset();
    const cached = this.scrollback.get(sessionId);
    if (cached) {
      this.term.write(cached);
    } else {
      this.term.writeln(`\x1b[33m[O:conpty_host]\x1b[0m Switched to \x1b[36mpty.${sessionId}\x1b[0m`);
    }
    this.skel().dispatchVerb('pty_resize', `${sessionId}#${this.cols()}#${this.rows()}`);
  }

  spawnSession(): void {
    const sid = this.newSessionId().trim() || `pty-${Date.now() % 10000}`;
    const cmd = packShitCell(this.newCmd().trim() || 'pwsh.exe -NoLogo -NoProfile');
    const cwd = packShitCell(this.newCwd().trim());

    if (!this.sessions().includes(sid)) {
      this.sessions.update((list) => [...list, sid]);
    }
    this.skel().dispatchVerb('pty_spawn', `${sid}#${cmd}#${cwd}`);
    this.selectSession(sid);
  }

  stopSession(sessionId: string): void {
    this.skel().dispatchVerb('pty_stop', sessionId);
    this.scrollback.delete(sessionId);
    this.sessions.update((list) => list.filter((s) => s !== sessionId));
    if (this.activeSession() === sessionId) {
      const fallback = this.sessions()[0] ?? 'pwsh-ax';
      this.selectSession(fallback);
    }
  }

  clearActive(): void {
    this.scrollback.delete(this.activeSession());
    this.term?.clear();
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.term?.dispose();
  }
}
