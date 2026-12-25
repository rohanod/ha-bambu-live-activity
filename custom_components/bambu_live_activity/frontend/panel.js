// Integration-owned dashboard using Home Assistant state and entity actions.
const STATUS = {
  running: { text: 'Printing', icon: 'mdi:printer-3d' },
  pause: { text: 'Paused', icon: 'mdi:pause' },
  prepare: { text: 'Preparing…', icon: 'mdi:radiator' },
  slicing: { text: 'Preparing…', icon: 'mdi:layers-triple' },
  finish: { text: 'Finished', icon: 'mdi:check' },
  failed: { text: 'Print failed', icon: 'mdi:alert' },
  idle: { text: 'Idle', icon: 'mdi:printer-3d' },
  off: { text: 'Off', icon: 'mdi:power', title: 'The printer is off' },
  starting: { text: 'Starting…', icon: 'mdi:power', title: 'Waiting for the printer' },
  unavailable: { text: 'Printer unavailable', icon: 'mdi:lan-disconnect', title: 'Check the printer connection' },
};

export function presentation(states, entities, now = Date.now(), locale = 'en', timeZone = 'UTC', hourCycle = 'h23') {
  const state = key => states[entities[key]];
  const rawStatus = state('print_status')?.state ?? 'unknown';
  const reported = ({ preparing: 'prepare', printing: 'running', paused: 'pause', finished: 'finish' })[rawStatus] ?? rawStatus;
  // An unreachable printer with a smart plug has an obvious reason: it is off, or still starting up.
  const plug = state('plug');
  const status = reported !== 'unavailable' && reported in STATUS ? reported
    : plug?.state === 'off' ? 'off'
      : plug?.state === 'on' && now - Date.parse(plug.last_changed) < 180000 ? 'starting' : 'unavailable';
  const validText = value => value && !['unknown', 'unavailable', 'none'].includes(value.toLowerCase());
  const rawProgress = state('print_progress')?.state;
  const number = validText(rawProgress) ? Number(rawProgress) : NaN;
  const progress = Number.isFinite(number) ? Math.max(0, Math.min(100, Math.floor(number))) : 0;
  const percent = Number.isFinite(number) ? `${progress}%` : '—';
  const rawEnd = Date.parse(state('end_time')?.state);
  const end = rawEnd > now && rawEnd - now < 14 * 86400000 ? rawEnd : NaN;
  const rem = state('remaining_time');
  const unit = rem?.attributes?.unit_of_measurement?.toLowerCase();
  let minutes = Number.isFinite(end) ? (end - now) / 60000 :
    Number(rem?.state) * (['h', 'hour', 'hours'].includes(unit) ? 60 : ['s', 'sec', 'seconds'].includes(unit) ? 1 / 60 : 1);
  minutes = Math.ceil(minutes);
  const remaining = Number.isFinite(minutes) && minutes > 0 ?
    (minutes >= 60 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`) : '—';
  const finish = Number.isFinite(end) ? new Intl.DateTimeFormat(locale, {
    hour: '2-digit', minute: '2-digit', hourCycle, timeZone,
  }).format(end) : '—';
  // A bare time is ambiguous once the print runs past midnight.
  const dayOf = time => new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(time);
  const day = !Number.isFinite(end) || dayOf(end) === dayOf(now) ? ''
    : dayOf(end) === dayOf(now + 86400000) ? 'tomorrow' : new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone }).format(end);
  const message = STATUS[status].text;
  const name = state('model_name')?.state;
  const active = ['running', 'pause', 'prepare', 'slicing'].includes(status);
  return { status, active, day, title: STATUS[status].title ?? (validText(name) ? name : status === 'idle' ? 'No print running' : 'Untitled print'), percent, progress, message,
    remaining: active ? remaining : '—', finish: active ? finish : '—' };
}

// The state is the image's timestamp, so a new cover gets a new URL.
export function coverUrl(hass, entityId) {
  const cover = hass.states[entityId];
  const path = cover?.attributes?.entity_picture;
  if (!path || cover.state === 'unavailable' || cover.state === 'unknown') return '';
  const url = `${path}${path.includes('?') ? '&' : '?'}state=${encodeURIComponent(cover.state)}`;
  return hass.hassUrl ? hass.hassUrl(url) : url;
}

export function degrees(entry) {
  return entry?.state?.trim() && Number.isFinite(Number(entry.state)) ? `${Math.round(Number(entry.state))}°` : '';
}

export function temperatureLabel(label, current, target) {
  const goal = degrees(target);
  if (!goal || goal === '0°') return label;
  return Number(current?.state) < Number(target.state) - 3 ? `${label}, heating to ${goal}` : `${label}, target ${goal}`;
}

// Once a print is done, the layer count is old news; whether it is ready to remove is not.
export function bedAdvice(bed) {
  const now = degrees(bed);
  if (!now) return '';
  return Number(bed.state) > 40 ? `Bed is still ${now}. Let it cool before removing the print.` : 'The bed has cooled. Ready to remove.';
}

const TEMPERATURES = [['nozzle', 'Nozzle', 'mdi:printer-3d-nozzle'], ['bed', 'Bed', 'mdi:radiator']];
const DETAILS = [
  ['stage', 'Stage', 'mdi:layers-triple'], ['filament', 'Filament', 'mdi:palette-swatch'],
  ['ams_status', 'AMS', 'mdi:tray-full'], ['maintenance', 'Maintenance', 'mdi:wrench'],
];
const CONFIRM = {
  stop: { title: 'Stop this print?', text: 'You can’t resume it afterwards.', cancel: 'Keep printing', confirm: 'Stop print' },
  plug: { title: 'Cut power to the printer?', text: 'A print is in progress and will be interrupted.', cancel: 'Keep power on', confirm: 'Cut power' },
};
// Shown on the button until the printer reports the change.
const WORKING = { pause: 'Pausing…', resume: 'Resuming…', stop: 'Stopping…' };
const ACTIONS = {
  pause: 'pause the print', resume: 'resume the print', stop: 'stop the print',
  chamber_light: 'switch the light', plug: 'switch the smart plug', speed: 'change the print speed',
};
const NEXT = {
  pause: { label: 'Pause', icon: 'mdi:pause' }, resume: { label: 'Resume', icon: 'mdi:play' },
  plug: { label: 'Turn on', icon: 'mdi:power' },
};
const pretty = text => text.replaceAll('_', ' ');
// Rewriting identical text would drop selections and make screen readers repeat themselves.
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

class BambuLiveActivityPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    // Only fixed markup enters innerHTML. Entity values always use textContent.
    this.shadowRoot.innerHTML = `
      <style>
        /* Material 3 Expressive roles. Surfaces follow the Home Assistant theme; containers stay pastel in light and dark. */
        :host { display:block; min-height:100%; font-family:var(--ha-font-family-body,inherit);
          color:var(--primary-text-color,#212121); background:var(--primary-background-color,#fafafa);
          --muted:color-mix(in srgb,var(--secondary-text-color,#666) 78%,var(--primary-text-color,#212121));
          --surface:color-mix(in srgb,var(--primary-text-color,#212121) 6%,var(--primary-background-color,#fafafa));
          --surface-high:color-mix(in srgb,var(--primary-text-color,#212121) 12%,var(--primary-background-color,#fafafa));
          --surface-highest:color-mix(in srgb,var(--primary-text-color,#212121) 18%,var(--primary-background-color,#fafafa));
          --on-container:#cfc4ee; --on-text:#1d1338;
          --good:#bde8c5; --good-deep:#8fd6a0; --on-good:#0a2a13;
          --busy:#f5dd9d; --busy-deep:#e9c15f; --on-busy:#2b2000;
          --bad:#ffd9d4; --bad-deep:#ffb3a9; --on-bad:#410003;
          --spring:.3s cubic-bezier(.34,1.4,.64,1); --ease-out:cubic-bezier(.23,1,.32,1); }
        main { box-sizing:border-box; max-width:1120px; margin-inline:auto; container-type:inline-size;
          padding:8px max(12px,env(safe-area-inset-right)) calc(88px + env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left)); }
        [hidden] { display:none !important; }
        header { display:flex; align-items:center; gap:4px; min-height:56px; padding-inline-start:4px; }
        h1 { flex:1; min-width:0; margin:0; font-size:1.5rem; font-weight:500; line-height:1.25; overflow-wrap:anywhere; }
        h2, p { margin:0; }
        .label { display:flex; align-items:center; gap:10px; margin:0 0 12px; padding-inline-start:8px; font-size:1rem; font-weight:500; color:var(--muted); }
        ha-icon { --mdc-icon-size:24px; display:inline-flex; flex:none; width:24px; height:24px; }
        .label ha-icon { --mdc-icon-size:20px; width:20px; height:20px; }
        .cards { display:flex; flex-direction:column; gap:28px; }
        .cards > * { min-width:0; }
        .controls:not(:has(.tiles > :not([hidden]))) { display:none; }

        .overview { --bg:var(--surface); --fg:var(--primary-text-color,#212121); --soft:var(--surface-high); --deep:var(--surface-high);
          position:relative; isolation:isolate; overflow:hidden;
          display:grid; grid-template-columns:auto minmax(0,1fr); gap:20px 16px; align-items:center;
          padding:20px; border-radius:36px; background:var(--bg); color:var(--fg); transition:background .4s; }
        .overview:is([data-status="running"],[data-status="finish"]) { --bg:var(--good); --deep:var(--good-deep); --fg:var(--on-good); }
        .overview:is([data-status="pause"],[data-status="prepare"],[data-status="slicing"]) { --bg:var(--busy); --deep:var(--busy-deep); --fg:var(--on-busy); }
        .overview[data-status="failed"] { --bg:var(--bad); --deep:var(--bad-deep); --fg:var(--on-bad); }
        .overview:is([data-status="running"],[data-status="finish"],[data-status="pause"],[data-status="prepare"],[data-status="slicing"],[data-status="failed"]) {
          --soft:rgb(255 255 255 / .45); }
        /* The part itself is the progress display: it gains colour from the plate up. */
        .art { position:relative; width:clamp(92px,28cqi,132px); aspect-ratio:1; border-radius:24px; overflow:hidden; background:var(--soft); }
        .art img { position:absolute; inset:6%; width:88%; height:88%; object-fit:contain; }
        .art .unprinted { filter:grayscale(1); opacity:.28; }
        .art .printed { clip-path:inset(calc(100% - var(--done,100%)) 0 0 0); transition:clip-path .6s ease; }
        /* Plays once, only when a print finishes while you are watching. */
        .art.done { animation:done .7s var(--ease-out); }
        @keyframes done { 35% { transform:scale(1.06) rotate(-1.5deg); } }
        .job { min-width:0; }
        .art[hidden] ~ .job { grid-column:1 / -1; }
        .status { display:inline-flex; align-items:center; gap:6px; min-height:32px; box-sizing:border-box; padding:4px 14px 4px 10px; border-radius:16px;
          background:var(--soft); font-size:0.9375rem; font-weight:500; }
        .status ha-icon { --mdc-icon-size:18px; width:18px; height:18px; }
        .title { margin-block-start:8px; font-size:clamp(1.375rem,4cqi,2.25rem); font-weight:500; line-height:1.2; letter-spacing:-.01em; text-wrap:balance; overflow-wrap:anywhere; }
        .timing { grid-column:1 / -1; display:grid; gap:12px; min-width:0; font-variant-numeric:tabular-nums; }
        .numbers { display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:0 16px; }
        .percent { font-size:clamp(4rem,12cqi,7rem); font-weight:500; line-height:.95; letter-spacing:-.045em; font-variant-numeric:normal; }
        .left { font-size:clamp(1.125rem,2.6cqi,1.5rem); font-weight:500; }
        /* The card itself is the progress bar: a deeper tone of its own colour floods in behind the content. */
        .fill { position:absolute; z-index:-1; inset:0; transform:translateX(calc(var(--done,0%) - 100%)); background:var(--deep); transition:transform .8s cubic-bezier(.2,0,0,1),background .4s; }
        .fill:dir(rtl) { transform:translateX(calc(100% - var(--done,0%))); }
        .minor { display:flex; justify-content:space-between; flex-wrap:wrap; gap:4px 16px; font-size:0.9375rem; line-height:1.4; }
        .minor:not(:has(.ends:not([hidden]))):has(.layer:empty) { display:none; }

        button { box-sizing:border-box; font:inherit; color:inherit; border:0; cursor:pointer; touch-action:manipulation; -webkit-tap-highlight-color:transparent;
          user-select:none; -webkit-user-select:none; -webkit-touch-callout:none; }
        button:focus-visible { outline:3px solid var(--primary-text-color,#212121); outline-offset:3px; }
        .overview button:focus-visible { outline-color:var(--fg); }
        button:disabled { opacity:.5; cursor:default; }
        button[aria-busy="true"] { cursor:progress; }
        /* Expressive press: corners tighten under the finger, then spring back. */
        .actions { grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:8px; }
        .actions button { flex:1 1 0; min-width:min-content; min-height:64px; padding:8px 16px; display:flex; align-items:center; justify-content:center; gap:10px;
          border-radius:32px; font-size:1rem; font-weight:600; transition:border-radius var(--spring),flex-grow var(--spring),background .15s; }
        .actions button:active:not(:disabled) { border-radius:16px; flex-grow:1.15; }
        .actions .main { flex-grow:1.6; background:var(--fg); color:var(--bg); }
        .actions .main:active:not(:disabled) { flex-grow:1.8; }
        .actions .stop { background:var(--soft); }
        .actions .main[aria-busy="true"] { background:color-mix(in srgb,var(--fg) 78%,var(--bg)); }
        @media (hover:hover) and (pointer:fine) {
          .actions .main:hover:not(:disabled) { background:color-mix(in srgb,var(--fg) 86%,var(--bg)); }
          .actions .stop:hover:not(:disabled) { background:rgb(255 255 255 / .7); }
          .group button[aria-pressed="false"]:hover:not(:disabled) { background:var(--surface-highest); }
        }

        .tiles { display:flex; flex-wrap:wrap; gap:8px; }
        .tile { box-sizing:border-box; flex:1 1 40%; min-width:0; min-height:148px; padding:16px; display:flex; flex-direction:column; align-items:flex-start; gap:16px;
          border-radius:32px; background:var(--surface); text-align:start; transition:border-radius var(--spring),background .15s,color .15s; }
        button.tile:active:not(:disabled) { border-radius:20px; }
        @media (hover:hover) and (pointer:fine) {
          button.tile:hover:not(:disabled), .row:hover { background:var(--surface-high); }
          button.tile[aria-checked="true"]:hover:not(:disabled) { background:color-mix(in srgb,var(--on-container) 90%,var(--on-text)); }
        }
        .row:active { background:var(--surface-highest); }
        .head { align-self:stretch; display:flex; align-items:center; justify-content:space-between; }
        .hint { color:var(--muted); --mdc-icon-size:20px; width:20px; height:20px; margin-inline-end:4px; }
        /* A real switch marks the tiles that toggle; the others open their history. */
        .switch { box-sizing:border-box; position:relative; width:52px; height:32px; border:2px solid var(--muted); border-radius:16px; transition:background .15s,border-color .15s; }
        .switch::after { content:""; position:absolute; inset-block-start:2px; inset-inline-start:2px; width:24px; height:24px; border-radius:50%;
          background:var(--muted); transform:scale(.67); transition:transform var(--spring),background .15s; }
        [aria-checked="true"] .switch { background:var(--on-text); border-color:var(--on-text); }
        [aria-checked="true"] .switch::after { background:#fff; transform:translateX(20px); }
        [aria-checked="true"] .switch:dir(rtl)::after { transform:translateX(-20px); }
        .badge { width:48px; height:48px; border-radius:50%; display:grid; place-items:center; background:var(--surface-high); }
        .tile[aria-checked="true"] { background:var(--on-container); color:var(--on-text); }
        .tile[aria-checked="true"] .badge { background:#fff; }
        .text { margin-block-start:auto; min-width:0; max-width:100%; display:grid; gap:2px; }
        .name { font-size:1.25rem; font-weight:500; line-height:1.25; overflow-wrap:anywhere; }
        .name::first-letter { text-transform:uppercase; }
        .big .text { margin-block-start:0; }
        .big .name { font-size:clamp(2.25rem,8cqi,3rem); font-weight:400; line-height:1.05; letter-spacing:-.03em; font-variant-numeric:tabular-nums; }
        .sub { font-size:0.9375rem; color:var(--muted); font-variant-numeric:tabular-nums; }
        .tile[aria-checked="true"] .sub { color:inherit; }

        /* One grouped list instead of near-empty tiles: label on the left, value on the right. */
        .list { flex:1 0 100%; display:grid; gap:4px; border-radius:32px; overflow:hidden; }
        .list:not(:has(> :not([hidden]))) { display:none; }
        .row { display:flex; align-items:center; gap:14px; min-height:64px; box-sizing:border-box; padding:8px 20px 8px 16px; border-radius:6px; background:var(--surface);
          width:100%; text-align:start; transition:background .15s; }
        .row:focus-visible { outline-offset:-3px; border-radius:16px; }
        .row .badge { flex:none; width:40px; height:40px; }
        .row ha-icon { --mdc-icon-size:20px; width:20px; height:20px; }
        .row .sub { flex:none; font-size:1rem; }
        .row .hint { margin-inline-start:-6px; }
        .row .name { margin-inline-start:auto; min-width:0; font-size:1rem; text-align:end; }

        .speed { flex-basis:100%; min-height:0; }
        .speed-head { display:flex; align-items:center; gap:14px; }
        .group { align-self:stretch; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px; }
        .group button { min-height:52px; padding:8px 14px; border-radius:16px; font-size:0.9375rem; font-weight:500; text-transform:capitalize;
          background:var(--surface-high); transition:border-radius var(--spring),background .15s,color .15s; }
        .group button:active:not(:disabled) { border-radius:10px; }
        .group button[aria-pressed="true"] { border-radius:26px; background:var(--on-container); color:var(--on-text); font-weight:600; }
        .group button[aria-pressed="true"]::before { content:"✓ "; content:"✓ " / ""; }

        .warnings { padding:20px; border-radius:32px; background:var(--bad); color:var(--on-bad); }
        .warnings .label { padding:0; color:inherit; font-size:1.25rem; }
        .warnings .label ha-icon { --mdc-icon-size:24px; width:24px; height:24px; }
        ul { margin:0; padding:0; list-style:none; }
        li { max-width:70ch; line-height:1.5; overflow-wrap:anywhere; text-wrap:pretty; }
        .code { display:block; font-size:0.9375rem; opacity:.8; }
        li + li { margin-block-start:12px; }
        .toast { position:fixed; z-index:1; inset-block-end:calc(16px + env(safe-area-inset-bottom)); inset-inline:16px; width:fit-content; max-width:480px;
          box-sizing:border-box; margin-inline:auto; padding:4px 8px 4px 20px; min-height:52px; display:flex; align-items:center; gap:8px; border-radius:26px; font-size:0.9375rem;
          background:var(--primary-text-color,#212121); color:var(--primary-background-color,#fafafa);
          opacity:0; transform:translateY(12px); pointer-events:none; transition:opacity .15s,transform .15s var(--ease-out); }
        .toast.open { opacity:1; transform:none; pointer-events:auto; transition-duration:.25s; }
        .action-result { line-height:1.4; padding-block:8px; padding-inline-end:12px; }
        .dismiss { flex:none; min-height:44px; padding:0 14px; border-radius:22px; background:none; font-size:0.9375rem; font-weight:600; }
        .dismiss:focus-visible { outline-color:currentColor; outline-offset:-4px; }

        dialog { box-sizing:border-box; width:min(400px,calc(100vw - 32px)); padding:24px; border:0; border-radius:32px;
          background:var(--surface-high); color:var(--primary-text-color,#212121); opacity:0; transform:scale(.99); pointer-events:none;
          overscroll-behavior:contain; transition:opacity .15s var(--ease-out),transform .15s var(--ease-out); }
        dialog[open] { opacity:1; transform:none; pointer-events:auto; transition-duration:.35s; }
        dialog::backdrop { background:rgb(0 0 0 / .55); opacity:0; overflow:hidden; overscroll-behavior:contain; transition:opacity .15s; }
        dialog[open]::backdrop { opacity:1; }
        @starting-style { dialog[open] { opacity:0; transform:scale(.98); } dialog[open]::backdrop { opacity:0; } }
        /* Safari and Firefox cannot keep a closing dialog on top, so there it closes at once instead of jumping. */
        @supports (overlay:auto) {
          dialog { transition:opacity .15s var(--ease-out),transform .15s var(--ease-out),display .15s,overlay .15s; transition-behavior:allow-discrete; }
          dialog::backdrop { transition:opacity .15s,display .15s,overlay .15s; transition-behavior:allow-discrete; }
        }
        dialog h2 { font-size:1.5rem; font-weight:500; line-height:1.25; text-wrap:balance; }
        dialog p { margin-block:8px 24px; font-size:1rem; line-height:1.5; color:var(--muted); }
        .choices { display:flex; flex-wrap:wrap; gap:8px; }
        .choices button { flex:1 1 140px; min-height:56px; padding:8px 16px; border-radius:28px; font-size:1rem; font-weight:600; background:var(--surface-highest); transition:border-radius var(--spring); }
        .choices button:active { border-radius:16px; }
        .choices [value="confirm"] { background:var(--bad-deep); color:var(--on-bad); }

        @media (forced-colors:active) {
          .overview, .tile, .row, .warnings, .toast.open, .actions button, .group button { border:1px solid CanvasText; }
          button:is([aria-pressed="true"],[aria-checked="true"]) { outline:3px solid Highlight; outline-offset:-3px; }
          .fill { border-inline-end:3px solid Highlight; }
          .switch::after { background:ButtonText; }
          [aria-checked="true"] .switch::after { background:Highlight; }
        }
        /* rem follows the reader's text size, so this only applies when text is very large for the space. */
        @container (max-width:17rem) {
          .overview, .group { grid-template-columns:minmax(0,1fr); }
          .tile { flex-basis:100%; }
        }
        @container ((min-width:440px) and (max-width:599px)) or (min-width:900px) {
          .group { grid-template-columns:none; grid-auto-flow:column; }
        }
        @container (min-width:600px) {
          .overview { grid-template-columns:clamp(180px,32cqi,320px) minmax(0,1fr); gap:20px clamp(20px,3cqi,32px); padding:clamp(20px,2.4cqi,28px); }
          .art { grid-row:1 / 4; width:100%; border-radius:28px; }
          .art[hidden] ~ :is(.timing,.actions) { grid-column:1 / -1; }
          .job { align-self:end; }
          .timing, .actions { grid-column:2; align-self:start; }
          /* Flex, not fixed columns: whichever sections exist share the full width. */
          .cards { flex-flow:row wrap; align-items:flex-start; gap:28px 20px; }
          .cards > * { flex:1 1 280px; }
          .cards > :is(.overview,.warnings) { flex-basis:100%; }
        }
        @media (prefers-reduced-motion:reduce) {
          /* Fades and colour changes stay; anything that moves, grows or reshapes does not. */
          *, *::before, *::after, dialog::backdrop { transition-property:opacity,color,background-color,border-color !important; animation:none !important; }
        }
      </style>
      <main>
        <header><ha-menu-button></ha-menu-button><h1>Printer dashboard</h1></header>
        <div class="cards">
          <section class="overview" aria-labelledby="print-heading">
            <div class="fill" role="progressbar" aria-label="Print progress" aria-valuemin="0" aria-valuemax="100"></div>
            <div class="art" hidden><img class="unprinted" alt=""><img class="printed" alt=""></div>
            <div class="job">
              <div class="status"><ha-icon></ha-icon><span class="message" role="status"></span></div>
              <h2 class="title" id="print-heading"></h2>
            </div>
            <div class="timing">
              <div class="numbers"><span class="percent"></span><span class="left"><span class="remaining"></span> left</span></div>
              <div class="minor"><span class="layer"></span><span class="ends"></span></div>
            </div>
            <div class="actions">
              <button type="button" class="main" data-control="pause"><ha-icon></ha-icon><span></span></button>
              <button type="button" class="stop" data-control="stop"><ha-icon icon="mdi:stop"></ha-icon><span>Stop</span></button>
            </div>
          </section>
          <section class="warnings" hidden><h2 class="label"><ha-icon icon="mdi:alert"></ha-icon>Printer warnings</h2><ul></ul></section>
          <section class="controls"><h2 class="label"><ha-icon icon="mdi:tune-variant"></ha-icon>Controls</h2>
            <div class="tiles">
              <div class="tile speed" role="group" aria-label="Print speed">
                <div class="speed-head"><span class="badge"><ha-icon icon="mdi:speedometer"></ha-icon></span><span class="name">Print speed</span></div>
                <div class="group"></div>
              </div>
              <button type="button" class="tile" role="switch" data-control="chamber_light">
                <span class="head"><span class="badge"><ha-icon></ha-icon></span><span class="switch"></span></span>
                <span class="text"><span class="name">Light</span><span class="sub"></span></span>
              </button>
              <button type="button" class="tile" role="switch" data-control="plug">
                <span class="head"><span class="badge"><ha-icon></ha-icon></span><span class="switch"></span></span>
                <span class="text"><span class="name">Smart plug</span><span class="sub"></span></span>
              </button>
            </div>
          </section>
          <section class="details"><h2 class="label"><ha-icon icon="mdi:printer-3d"></ha-icon>Printer</h2>
            <div class="tiles">
              ${TEMPERATURES.map(([key, , icon]) => `<button type="button" class="tile big" data-detail="${key}" aria-haspopup="dialog">
                <span class="head"><span class="badge"><ha-icon icon="${icon}"></ha-icon></span><ha-icon class="hint" icon="mdi:chart-line"></ha-icon></span>
                <span class="text"><span class="name"></span><span class="sub"></span></span>
              </button>`).join('')}
              <div class="list">${DETAILS.map(([key, label, icon]) => `<button type="button" class="row" data-detail="${key}" aria-haspopup="dialog">
                <span class="badge"><ha-icon icon="${icon}"></ha-icon></span><span class="sub">${label}</span><span class="name"></span><ha-icon class="hint" icon="mdi:chevron-right"></ha-icon>
              </button>`).join('')}</div>
            </div>
          </section>
        </div>
      </main>
      <div class="toast"><p class="action-result" role="status"></p><button type="button" class="dismiss" hidden>Dismiss</button></div>
      <dialog closedby="any" aria-labelledby="ask-title" aria-describedby="ask-text"><form method="dialog">
        <h2 id="ask-title"></h2><p id="ask-text"></p>
        <div class="choices"><button value="cancel" autofocus></button><button value="confirm"></button></div>
      </form></dialog>`;
    this.shadowRoot.querySelector('.printed').addEventListener('error', event => {
      event.target.parentElement.hidden = true;
    });
    this.shadowRoot.addEventListener('click', event => {
      const { control: key, option, detail } = event.target.closest('button')?.dataset ?? {};
      if (key) void this._request(key, option);
      if (detail) this._moreInfo(detail);
    });
    // Take the answer from the button itself: the close event can arrive late, after the dialog has opened again.
    const dialog = this.shadowRoot.querySelector('dialog');
    dialog.addEventListener('click', event => {
      const choice = event.target.closest('button')?.value;
      if (choice) this._answer?.(choice === 'confirm');
      else if (!('closedBy' in HTMLDialogElement.prototype) && pressedOutside && outside(event)) dialog.close();
    });
    // Safari has no closedby. Check the position, because the dialog's own padding also reports the dialog as target.
    let pressedOutside = false;
    const outside = event => {
      const box = dialog.getBoundingClientRect();
      return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    };
    dialog.addEventListener('pointerdown', event => { pressedOutside = outside(event); });
    dialog.addEventListener('close', () => { if (!dialog.open) this._answer?.(false); });
    this.shadowRoot.querySelector('.dismiss').addEventListener('click', () => this._say(''));
  }

  _entity(key) { return this._hass?.states[this._panel?.config?.entities?.[key]]; }

  _value(key) {
    const state = this._entity(key)?.state;
    return state && !['unknown', 'unavailable', 'none'].includes(state) ? state : '';
  }

  _unusable(key) { return (this._entity(key)?.state ?? 'unavailable') === 'unavailable'; }

  // Home Assistant's own dialog, with the entity's history graph.
  _moreInfo(detail) {
    const entities = this._panel.config.entities;
    const entityId = entities[detail] ?? entities[`${detail}_temp`];
    this.dispatchEvent(new CustomEvent('hass-more-info', { bubbles: true, composed: true, detail: { entityId } }));
  }

  _current(key) {
    return key in WORKING ? this._status : this._entity(key)?.state;
  }

  // A command is open from the tap until the printer reports a change, not just until the call returns.
  _awaiting(key) {
    const sent = this._sent?.[key];
    if (sent && this._current(key) !== sent.from) this._settle(key);
    return Boolean(this._sent?.[key]);
  }

  _settle(key) {
    clearTimeout(this._sent?.[key]?.timer);
    delete this._sent?.[key];
  }

  async _request(key, option) {
    const risky = () => this._printing && (key === 'stop' || (key === 'plug' && this._value('plug') === 'on'));
    if (risky()) {
      // The print can end while the question is open; then the answer no longer applies.
      if (!await this._confirm(CONFIRM[key]) || !risky()) return;
    } else if (key === 'stop') return;
    await this._runControl(key, option);
  }

  _confirm({ title, text, cancel, confirm }) {
    const dialog = this.shadowRoot.querySelector('dialog');
    dialog.querySelector('h2').textContent = title;
    dialog.querySelector('p').textContent = text;
    dialog.querySelector('[value="cancel"]').textContent = cancel;
    dialog.querySelector('[value="confirm"]').textContent = confirm;
    this._answer?.(false);
    if (!dialog.open) dialog.showModal();
    return new Promise(resolve => { this._answer = resolve; });
  }

  // Only problems get a message, and it stays until dismissed or the next command.
  _say(text) {
    const root = this.shadowRoot;
    clearTimeout(this._toast);
    root.querySelector('.toast').className = text ? 'toast open' : 'toast';
    root.querySelector('.dismiss').hidden = !text;
    if (text) root.querySelector('.action-result').textContent = text;
    else this._toast = setTimeout(() => { root.querySelector('.action-result').textContent = ''; }, 200);
  }

  set hass(value) {
    const old = this._hass;
    this._hass = value;
    const ids = Object.values(this._panel?.config?.entities ?? {});
    // Home Assistant pushes every state change in the house; redraw only for this printer's.
    if (old && old.locale === value.locale && old.config === value.config && ids.every(id => old.states[id] === value.states[id])) {
      this.shadowRoot.querySelector('ha-menu-button').hass = value;
      return;
    }
    this._render();
  }
  set panel(value) { this._panel = value; this._render(); }
  set narrow(value) { this._narrow = value; this._render(); }

  connectedCallback() {
    this._render();
    // Local display clock only: no HA service calls, polling or notifications.
    this._clock = setInterval(() => this._render(), 60000);
  }

  disconnectedCallback() {
    Object.keys(this._sent ?? {}).forEach(key => this._settle(key));
    clearInterval(this._clock);
    clearTimeout(this._toast);
    this.shadowRoot.querySelector('dialog').close();
  }

  _render() {
    const config = this._panel?.config;
    if (!config || !this._hass) return;
    const root = this.shadowRoot;
    const { locale, config: home } = this._hass;
    const view = presentation(this._hass.states, config.entities, Date.now(), locale?.language || 'en',
      home?.time_zone || 'UTC', locale?.time_format === '12' ? 'h12' : 'h23');
    setText(root.querySelector('h1'), config.printer_name || 'Printer dashboard');
    const menu = root.querySelector('ha-menu-button');
    menu.hass = this._hass;
    menu.narrow = Boolean(this._narrow);
    if (view.status !== this._status) root.querySelector('.art').classList.toggle('done', this._status === 'running' && view.status === 'finish');
    this._status = view.status;
    this._printing = view.active;
    this._renderPrint(view);
    this._renderArt(view);
    this._renderActions(view);
    this._renderWarnings();
    this._renderSwitches();
    this._renderSpeed();
    this._renderDetails(view);
  }

  _renderPrint(view) {
    const root = this.shadowRoot;
    root.querySelector('.overview').dataset.status = view.status;
    root.querySelector('.status ha-icon').setAttribute('icon', STATUS[view.status].icon);
    for (const key of ['title', 'percent', 'message', 'remaining']) setText(root.querySelector(`.${key}`), view[key]);
    const layers = ['current_layer', 'total_layers'].map(key => this._entity(key)?.state).filter(layer => Number(layer) > 0);
    setText(root.querySelector('.layer'), view.status === 'finish' ? bedAdvice(this._entity('bed_temp'))
      : layers.length === 2 ? `Layer ${layers.join(' of ')}` : '');
    setText(root.querySelector('.ends'), `Finishes ${view.day ? `${view.day} ` : ''}at ${view.finish}`);
    root.querySelector('.ends').hidden = view.finish === '—';
    root.querySelector('.left').hidden = view.remaining === '—';
    root.querySelector('.percent').hidden = view.percent === '—';
    root.querySelector('.timing').hidden = view.percent === '—' && view.remaining === '—';
    const fill = root.querySelector('.fill');
    fill.hidden = view.percent === '—';
    fill.setAttribute('aria-valuenow', view.progress);
    fill.style.setProperty('--done', `${view.progress}%`);
  }

  _renderArt(view) {
    const art = this.shadowRoot.querySelector('.art');
    const src = coverUrl(this._hass, this._panel.config.entities.cover);
    if (src !== this._cover) {
      this._cover = src;
      art.hidden = !src;
      for (const image of art.children) src ? image.src = src : image.removeAttribute('src');
    }
    art.style.setProperty('--done', view.percent === '—' ? '100%' : view.percent);
  }

  // The first button is always the one obvious next step, so keyboard focus survives when it changes.
  _renderActions({ status, active }) {
    const root = this.shadowRoot;
    const next = status === 'off' ? 'plug' : status === 'pause' && this._entity('resume') ? 'resume' : 'pause';
    const { label, icon } = NEXT[next];
    const main = root.querySelector('.main');
    main.dataset.control = next;
    setText(main.querySelector('span'), this._awaiting(next) ? WORKING[next] ?? 'Turning on…' : label);
    main.querySelector('ha-icon').setAttribute('icon', icon);
    main.hidden = !this._entity(next);
    main.disabled = this._unusable(next) || (next === 'pause' && status !== 'running');
    const stop = root.querySelector('.stop');
    stop.hidden = !active || !this._entity('stop');
    stop.disabled = this._unusable('stop');
    setText(stop.querySelector('span'), this._awaiting('stop') ? WORKING.stop : 'Stop');
    for (const button of [main, stop]) button.setAttribute('aria-busy', String(this._awaiting(button.dataset.control)));
    root.querySelector('.actions').hidden = !(active || status === 'off') || (main.hidden && stop.hidden);
  }

  _renderWarnings() {
    const root = this.shadowRoot;
    const errors = this._entity('hms')?.attributes?.errors;
    const warnings = (Array.isArray(errors) && this._value('hms') ? errors.filter(error => error?.code) : [])
      .map(error => [String(error.description || error.severity || 'Check the printer'), `Code ${error.code}`]);
    root.querySelector('.warnings').hidden = !warnings.length;
    if (JSON.stringify(warnings) === this._warnings) return;
    this._warnings = JSON.stringify(warnings);
    root.querySelector('ul').replaceChildren(...warnings.map(([text, code]) => {
      const item = document.createElement('li');
      const small = document.createElement('span');
      small.className = 'code';
      small.textContent = code;
      item.append(text, small);
      return item;
    }));
  }

  // Light and speed show the new state at once and fall back if it fails. Power never claims what is not confirmed.
  _shown(key) { return this._awaiting(key) ? this._sent[key].to : this._value(key); }

  _renderSwitches() {
    const power = this._entity('plug_power');
    const watts = Number.isFinite(parseFloat(this._value('plug_power')))
      ? ` · ${power.state} ${power.attributes?.unit_of_measurement ?? 'W'}` : '';
    for (const [key, icon, detail] of [['chamber_light', 'mdi:lightbulb', ''], ['plug', 'mdi:power-plug', watts]]) {
      const tile = this.shadowRoot.querySelector(`.tile[data-control="${key}"]`);
      const pending = key === 'plug' && this._awaiting(key);
      const on = (key === 'plug' ? this._value(key) : this._shown(key)) === 'on';
      tile.hidden = !this._entity(key);
      tile.disabled = !this._value(key);
      tile.setAttribute('aria-checked', String(on));
      tile.setAttribute('aria-busy', String(pending));
      tile.querySelector('ha-icon').setAttribute('icon', on ? icon : `${icon}-outline`);
      setText(tile.querySelector('.sub'), !this._value(key) ? 'Unavailable'
        : pending ? `Turning ${this._sent[key].to}…` : on ? `On${detail}` : 'Off');
    }
  }

  _renderSpeed() {
    const options = this._entity('speed')?.attributes?.options ?? [];
    const group = this.shadowRoot.querySelector('.group');
    this.shadowRoot.querySelector('.speed').hidden = !options.length;
    if ([...group.children].map(button => button.dataset.option).join() !== options.join()) {
      group.replaceChildren(...options.map(option => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.control = 'speed';
        button.dataset.option = option;
        button.textContent = pretty(option);
        return button;
      }));
    }
    for (const button of group.children) {
      button.setAttribute('aria-pressed', String(button.dataset.option === this._shown('speed')));
      button.disabled = !this._value('speed');
    }
  }

  _renderDetails({ message }) {
    const root = this.shadowRoot;
    // A stage that only repeats the status above adds nothing.
    const repeated = ['idle', message.toLowerCase()];
    const details = [
      ...TEMPERATURES.map(([key, label]) => [key, degrees(this._entity(`${key}_temp`)),
        temperatureLabel(label, this._entity(`${key}_temp`), this._entity(`${key}_target`))]),
      ...DETAILS.map(([key, label]) => {
        const text = pretty(this._value(key));
        return [key, key === 'stage' && repeated.includes(text.toLowerCase()) ? '' : text, label];
      }),
    ];
    for (const [key, text, label] of details) {
      const item = root.querySelector(`[data-detail="${key}"]`);
      item.hidden = !text;
      setText(item.querySelector('.name'), text);
      setText(item.querySelector('.sub'), label);
    }
    root.querySelector('.details').hidden = details.every(([, text]) => !text);
  }

  async _runControl(key, option) {
    const id = this._panel?.config?.entities?.[key];
    if (!id || this._entity(key)?.state === 'unavailable' || this._awaiting(key)) return;
    // Buttons are "unknown" until first pressed, but a switch without a known state cannot be switched.
    if (['plug', 'chamber_light'].includes(key) && !this._value(key)) return;
    const from = this._current(key);
    if (key === 'speed' && (option === from || !this._entity(key)?.attributes?.options?.includes(option))) return;
    const to = option ?? (from === 'on' ? 'off' : 'on');
    (this._sent ??= {})[key] = {
      from, to,
      timer: setTimeout(() => {
        this._settle(key);
        this._say('No response yet. Check the printer connection, then try again.');
        this._render();
      }, key in WORKING ? 20000 : 8000),
    };
    this._say('');
    this._render();
    // Say on or off outright: a toggle based on an outdated state would do the opposite of what was asked.
    const [domain, service, data] = {
      speed: ['select', 'select_option', { option }],
      plug: ['switch', `turn_${to}`],
      chamber_light: ['light', `turn_${to}`],
    }[key] ?? ['button', 'press'];
    try {
      // The last argument stops Home Assistant from adding its own error message to ours.
      await this._hass.callService(domain, service, { entity_id: id, ...data }, undefined, false);
    } catch {
      this._settle(key);
      this._say(`Unable to ${ACTIONS[key]}. Check the printer connection, then try again.`);
      this._render();
    }
  }

}

if (!customElements.get('bambu-live-activity-panel')) {
  customElements.define('bambu-live-activity-panel', BambuLiveActivityPanel);
}
