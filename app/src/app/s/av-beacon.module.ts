// S-PLANE: Visual I/O Sensor (Camera / Screenshare -> SHA-256 Visual Beacon) & Phone Dictateur Pad
import { Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { type VisualSourceKind } from '../o/O';
import { packShitCell } from '../o/shit-pack.util';
import { PRegistry } from '../p/P';
import { ShitWireService } from '../r/shit-wire.service';
import { AimcpSkeletonComponent } from './module-skeleton.component';

interface ServerVisualBeacon {
  readonly seq: number;
  readonly source: string;
  readonly targetWorker: string;
  readonly sha256Hex: string;
  readonly dim: string;
  readonly mime: string;
  readonly decodedBytes: number;
  readonly verifiedSha256: boolean;
  readonly throttled: boolean;
  readonly receivedTs: number;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

@Component({
  selector: 'app-av-beacon-module',
  imports: [AimcpSkeletonComponent],
  template: `
    <div class="flex flex-col gap-5">
      <app-aimcp-skeleton #skel capability="av_beacon" stage="S2_BESPOKE">
        <div class="flex flex-col gap-5">
          <!-- Hardware Modality & Target Bar -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-3 text-xs font-mono">
              <span class="font-semibold text-[#ECEEF2]">Visual I/O Sensor</span>
              <span class="text-[#38BDF8]">
                CAM:{{ hasCamera() ? '1' : '0' }} · SCR:{{ hasScreenshare() ? '1' : '0' }} · MIC:{{ hasMic() ? '1' : '0' }}
              </span>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <label class="text-xs font-mono text-[#8F98AA]" for="av-target-select">Target</label>
              <select
                id="av-target-select"
                class="bg-[#12151E] border border-[#262C3B] text-[#E5984B] rounded px-2.5 py-1.5 text-xs font-mono"
                [value]="targetWorker()"
                (change)="targetWorker.set($any($event.target).value)"
              >
                <option value="TERESA">TERESA (B580 GPU)</option>
                <option value="OLIVIA">OLIVIA (EXO RELAY)</option>
                <option value="SANNA">SANNA (OSPR GRAPH)</option>
                <option value="gpucore">gpucore (RAW)</option>
              </select>

              <button
                type="button"
                class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors whitespace-nowrap"
                [class]="activeSource() === 'camera'
                  ? 'bg-[#2A131A] border-[#FB7185] text-[#FB7185]'
                  : 'bg-[#181C27] border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B]'"
                (click)="toggleStream('camera')"
              >
                {{ activeSource() === 'camera' ? 'Stop Camera' : 'Arm Camera' }}
              </button>

              <button
                type="button"
                class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer transition-colors whitespace-nowrap"
                [class]="activeSource() === 'screenshare'
                  ? 'bg-[#2A131A] border-[#FB7185] text-[#FB7185]'
                  : 'bg-[#181C27] border-[#262C3B] text-[#ECEEF2] hover:border-[#E5984B]'"
                (click)="toggleStream('screenshare')"
              >
                {{ activeSource() === 'screenshare' ? 'Stop Share' : 'Arm Screenshare' }}
              </button>
            </div>
          </div>

          <!-- Video Monitor & Capture Trigger Grid -->
          <div class="grid grid-cols-1 lg:grid-cols-5 gap-4">
            <div class="lg:col-span-3 relative bg-[#0B0D12] border border-[#262C3B] rounded-lg min-h-[220px] flex items-center justify-center overflow-hidden">
              <video #videoEl autoplay muted playsinline class="w-full max-h-72 object-contain block"></video>
              @if (!activeSource()) {
                <div class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 p-4 text-center">
                  <span class="text-xs font-mono text-[#8F98AA]">
                    NO ACTIVE VISUAL STREAM
                  </span>
                  <span class="text-[11px] font-mono text-[#8F98AA]/80">
                    Arm Camera (getUserMedia) or Screenshare (getDisplayMedia) to emit &le;640px SHA-256 beacons
                  </span>
                </div>
              }
            </div>

            <div class="lg:col-span-2 flex flex-col gap-3">
              <button
                type="button"
                class="w-full px-3.5 py-2.5 rounded bg-[#E5984B] text-[#0B0D12] font-semibold text-xs hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                [disabled]="!activeSource() || capturing()"
                (click)="captureAndEmit()"
              >
                {{ capturing() ? 'Hashing Frame...' : 'Snap & Emit Visual Beacon' }}
              </button>

              <button
                type="button"
                class="w-full px-3.5 py-2 rounded border text-xs font-mono disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                [class]="autoPulse()
                  ? 'bg-[#261B15] border-[#E5984B] text-[#E5984B]'
                  : 'bg-[#181C27] border-[#262C3B] text-[#38BDF8] hover:border-[#38BDF8]'"
                [disabled]="!activeSource()"
                (click)="toggleAutoPulse()"
              >
                {{ autoPulse() ? 'Auto Pulse: ON (2.5s)' : 'Auto Pulse: OFF' }}
              </button>

              <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-3 flex flex-col gap-2 text-xs font-mono tabular-nums">
                <div class="flex items-center justify-between">
                  <span class="text-[#8F98AA]">Beacons Emitted</span>
                  <span class="text-[#ECEEF2] font-semibold">{{ store.visualBeaconsSent() }}</span>
                </div>
                <div class="flex items-center justify-between">
                  <span class="text-[#8F98AA]">Last Payload Bytes</span>
                  <span class="text-[#34D399] font-semibold">{{ lastBytes() }} B</span>
                </div>
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[#8F98AA] shrink-0">SHA-256</span>
                  <code class="text-[#38BDF8] truncate">
                    {{ store.lastVisualSha256() ? store.lastVisualSha256().slice(0, 20) + '...' : 'none' }}
                  </code>
                </div>
                @if (lastServerAck()) {
                  <div class="text-[11px] text-[#34D399] break-all pt-1 border-t border-[#1D2230]">
                    {{ lastServerAck() }}
                  </div>
                }
              </div>

              @if (errorMsg()) {
                <div class="bg-[#1A1014] border border-[#4C1D24] text-[#FB7185] rounded-md px-3 py-2 text-xs font-mono">
                  {{ errorMsg() }}
                </div>
              }
            </div>
          </div>

          <!-- Phone Dictateur & Mobile Command Pad -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="text-xs font-semibold text-[#ECEEF2] m-0">
                  Phone Dictateur Pad (dictate_cmd&#64;worker)
                </h3>
                <p class="text-[11px] text-[#8F98AA] m-0 mt-0.5">
                  Captures microphone transcripts or tactile command triggers as grid mutations
                </p>
              </div>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="px-3 py-1.5 rounded border text-xs font-mono cursor-pointer whitespace-nowrap"
                  [class]="listening()
                    ? 'bg-[#2A131A] border-[#FB7185] text-[#FB7185]'
                    : 'bg-[#181C27] border-[#262C3B] text-[#38BDF8] hover:border-[#38BDF8]'"
                  (click)="toggleDictation()"
                >
                  {{ listening() ? 'Listening (Stop)' : 'Voice Dictate' }}
                </button>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <input
                type="text"
                class="flex-1 min-w-[200px] bg-[#12151E] border border-[#262C3B] rounded px-3 py-1.5 text-xs font-mono text-[#ECEEF2]"
                [value]="dictateText()"
                (input)="dictateText.set($any($event.target).value)"
                (keydown.enter)="emitDictation(dictateText())"
                placeholder="Speak or type command trigger (e.g. sweep_octave_440_shift40)"
                aria-label="Dictateur Command Input"
              />
              <button
                type="button"
                class="px-3.5 py-1.5 rounded bg-[#E5984B] text-[#0B0D12] font-semibold text-xs hover:brightness-110 cursor-pointer whitespace-nowrap"
                (click)="emitDictation(dictateText())"
              >
                Send dictate_cmd
              </button>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              @for (preset of dictatePresets; track preset.label) {
                <button
                  type="button"
                  class="px-2.5 py-1 rounded bg-[#12151E] border border-[#262C3B] text-[11px] font-mono text-[#ECEEF2] hover:border-[#E5984B] cursor-pointer"
                  (click)="emitDictation(preset.cmd)"
                >
                  {{ preset.label }}
                </button>
              }
            </div>
          </div>

          <!-- Server-Verified Visual Beacon Audit Trail -->
          <div class="bg-[#0B0D12] border border-[#262C3B] rounded-lg p-4 flex flex-col gap-2.5">
            <div class="flex items-center justify-between text-xs">
              <span class="font-semibold text-[#ECEEF2]">Verified Server Visual Beacons (/api/ax/visuals)</span>
              <button
                type="button"
                class="px-2.5 py-1 rounded bg-[#181C27] border border-[#262C3B] text-[#38BDF8] text-[11px] font-mono cursor-pointer"
                (click)="loadRecentBeacons()"
              >
                Sync Beacons
              </button>
            </div>

            <div class="flex flex-col gap-1.5 max-h-44 overflow-y-auto">
              @for (b of serverBeacons(); track b.seq) {
                <div class="bg-[#12151E] border border-[#262C3B] rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                  <div class="flex items-center gap-2.5">
                    <span class="text-[#E5984B] font-semibold">#{{ b.seq }}</span>
                    <span class="text-[#38BDF8]">{{ b.source }} &rarr; {{ b.targetWorker }}</span>
                    <span class="text-[#8F98AA]">{{ b.dim }} · {{ b.decodedBytes }} B</span>
                  </div>
                  <div class="flex items-center gap-2.5">
                    <code class="text-[#8F98AA]">{{ b.sha256Hex.slice(0, 14) }}&hellip;</code>
                    <span [class]="b.verifiedSha256 ? 'text-[#34D399]' : 'text-[#FB7185]'">
                      {{ b.throttled ? 'THROTTLED' : b.verifiedSha256 ? 'SHA VERIFIED' : 'MISMATCH' }}
                    </span>
                  </div>
                </div>
              } @empty {
                <div class="text-xs font-mono text-[#8F98AA] py-3 text-center">
                  No server visual beacons logged yet.
                </div>
              }
            </div>
          </div>
        </div>
      </app-aimcp-skeleton>
    </div>
  `,
})
export class AvBeaconModuleComponent implements OnInit, OnDestroy {
  readonly p = inject(PRegistry);
  readonly store = inject(ShitWireService);
  readonly skel = viewChild<AimcpSkeletonComponent>('skel');
  private readonly videoRef = viewChild.required<ElementRef<HTMLVideoElement>>('videoEl');

  readonly activeSource = signal<VisualSourceKind | null>(null);
  readonly targetWorker = signal<string>('TERESA');
  readonly capturing = signal<boolean>(false);
  readonly autoPulse = signal<boolean>(false);
  readonly lastBytes = signal<number>(0);
  readonly errorMsg = signal<string>('');
  readonly lastServerAck = signal<string>('');
  readonly serverBeacons = signal<readonly ServerVisualBeacon[]>([]);

  readonly dictateText = signal<string>('sweep_440Hz_octave_40');
  readonly listening = signal<boolean>(false);

  readonly dictatePresets = [
    { label: 'Sweep 440*2^40', cmd: '440*2^40@TERESA' },
    { label: 'Scour Un-ACKed', cmd: 'ticket_scour#ops' },
    { label: 'Preflight Arm', cmd: 'preflight_arm#P:studio_dsp_96k' },
    { label: 'Beacon Ping', cmd: 'exo_sync#since=1042' },
  ] as const;

  readonly hasCamera = computed(() => this.p.availableModalities().includes('camera'));
  readonly hasScreenshare = computed(() => this.p.availableModalities().includes('screenshare'));
  readonly hasMic = computed(() => this.p.availableModalities().includes('phone_dictateur'));

  private stream: MediaStream | null = null;
  private pulseTimer: ReturnType<typeof setInterval> | null = null;
  private speechRec: SpeechRecognitionLike | null = null;
  private readonly offscreenCanvas =
    typeof document !== 'undefined' ? document.createElement('canvas') : null;

  ngOnInit(): void {
    void this.loadRecentBeacons();
  }

  async toggleStream(source: VisualSourceKind): Promise<void> {
    this.errorMsg.set('');
    if (this.activeSource() === source) {
      this.stopStream();
      return;
    }

    this.stopStream();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
      this.errorMsg.set('mediaDevices unavailable (requires HTTPS or localhost).');
      return;
    }

    try {
      const media =
        source === 'camera'
          ? await navigator.mediaDevices.getUserMedia({
              video: { width: { ideal: 1280 }, height: { ideal: 720 } },
              audio: false,
            })
          : await navigator.mediaDevices.getDisplayMedia({
              video: { frameRate: { ideal: 15, max: 30 } },
              audio: false,
            });

      const [track] = media.getVideoTracks();
      if (track) {
        track.onended = () => this.stopStream();
      }

      this.stream = media;
      this.activeSource.set(source);
      const vid = this.videoRef().nativeElement;
      vid.srcObject = media;
      await vid.play();
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : `Failed to acquire ${source}`);
      this.stopStream();
    }
  }

  stopStream(): void {
    if (this.pulseTimer !== null) {
      clearInterval(this.pulseTimer);
      this.pulseTimer = null;
    }
    this.autoPulse.set(false);

    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }

    const vid = this.videoRef()?.nativeElement;
    if (vid) vid.srcObject = null;
    this.activeSource.set(null);
  }

  toggleAutoPulse(): void {
    if (this.autoPulse()) {
      if (this.pulseTimer !== null) clearInterval(this.pulseTimer);
      this.pulseTimer = null;
      this.autoPulse.set(false);
      return;
    }

    if (!this.activeSource()) return;
    this.autoPulse.set(true);
    void this.captureAndEmit();
    this.pulseTimer = setInterval(() => {
      if (this.activeSource() && !this.capturing()) {
        void this.captureAndEmit();
      }
    }, 2500);
  }

  async captureAndEmit(): Promise<void> {
    const source = this.activeSource();
    const canvas = this.offscreenCanvas;
    const vid = this.videoRef().nativeElement;
    if (!source || !canvas || vid.videoWidth === 0 || vid.videoHeight === 0) return;

    this.capturing.set(true);
    try {
      const scale = Math.min(1, 640 / Math.max(vid.videoWidth, vid.videoHeight));
      const w = Math.max(1, Math.round(vid.videoWidth * scale));
      const h = Math.max(1, Math.round(vid.videoHeight * scale));
      canvas.width = w;
      canvas.height = h;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(vid, 0, 0, w, h);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.72)
      );
      if (!blob) return;

      const arrayBuf = await blob.arrayBuffer();
      const digestBuf = await crypto.subtle.digest('SHA-256', arrayBuf);
      const sha256Hex = Array.from(new Uint8Array(digestBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

      const bytes = new Uint8Array(arrayBuf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const base64Data = btoa(bin);

      const jacket = this.store.emitVisualBeacon({
        source,
        targetWorker: this.targetWorker(),
        sha256Hex,
        width: w,
        height: h,
        mime: 'image/jpeg',
        base64Data,
      });

      this.lastBytes.set(bytes.byteLength);

      const res = await fetch('/api/ax/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame: jacket, sessionId: 'u2ax-av-sensor' }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ackFrame?: string;
          recentVisualBeacons?: ServerVisualBeacon[];
        };
        if (data.ackFrame) this.lastServerAck.set(data.ackFrame);
        if (data.recentVisualBeacons) this.serverBeacons.set(data.recentVisualBeacons);
      }
    } catch (err) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Capture error');
    } finally {
      this.capturing.set(false);
    }
  }

  toggleDictation(): void {
    if (this.listening()) {
      this.speechRec?.stop();
      this.listening.set(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechCtor = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechCtor) {
      this.errorMsg.set('Browser SpeechRecognition unavailable — type or tap command triggers below.');
      return;
    }

    const rec = new SpeechCtor();
    rec.continuous = false;
    rec.interimResults = false;
    rec.lang = 'en-US';
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript?.trim() ?? '';
      if (transcript) {
        this.dictateText.set(transcript);
        void this.emitDictation(transcript);
      }
    };
    rec.onerror = (ev) => {
      this.errorMsg.set(`Speech error: ${ev.error ?? 'unknown'}`);
      this.listening.set(false);
    };
    rec.onend = () => {
      this.listening.set(false);
    };

    this.speechRec = rec;
    this.errorMsg.set('');
    this.listening.set(true);
    rec.start();
  }

  async emitDictation(rawText: string): Promise<void> {
    const clean = rawText.trim();
    if (!clean) return;
    this.dictateText.set(clean);
    this.p.mutateParam('dictate_cmd', clean);

    const target = this.targetWorker() || 'TERESA';
    const frame = `param_grid#dictate_cmd=${packShitCell(clean)}@${target}\u00a4`;
    this.skel()?.dispatchVerb('param_grid', `dictate_cmd=${packShitCell(clean)}@${target}`);

    try {
      const res = await fetch('/api/ax/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frame, sessionId: 'u2ax-dictateur' }),
      });
      if (res.ok) {
        const data = (await res.json()) as { ackFrame?: string };
        if (data.ackFrame) this.lastServerAck.set(`dictateur -> ${data.ackFrame}`);
      }
    } catch {
      // Handled in loopback store
    }
  }

  async loadRecentBeacons(): Promise<void> {
    try {
      const res = await fetch('/api/ax/visuals');
      if (!res.ok) return;
      const data = (await res.json()) as { beacons?: ServerVisualBeacon[] };
      if (data.beacons) this.serverBeacons.set(data.beacons);
    } catch {
      // Ignore offline fetch failure
    }
  }

  ngOnDestroy(): void {
    this.stopStream();
    this.speechRec?.stop();
  }
}
