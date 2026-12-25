// Integration-owned dashboard using Home Assistant state and entity actions.
export function presentation(states, entities, now = Date.now(), locale = 'en', timeZone = 'UTC') {
  const state = key => states[entities[key]];
  const rawStatus = state('print_status')?.state ?? 'unknown';
  const status = ({ preparing: 'prepare', printing: 'running', paused: 'pause', finished: 'finish' })[rawStatus] ?? rawStatus;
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
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone,
  }).format(end) : '—';
  const message = {
    running: 'Printing', pause: 'Paused',
    prepare: 'Preparing…', slicing: 'Preparing…', finish: 'Finished',
    failed: 'Print failed', idle: 'Idle',
  }[status] ?? 'Printer unavailable';
  const name = state('model_name')?.state;
  const active = ['running', 'pause', 'prepare', 'slicing'].includes(status);
  return { status, title: validText(name) ? name : '—', percent, progress, message,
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

export function temperature(current, target) {
  const valid = entry => entry?.state?.trim() && Number.isFinite(Number(entry.state));
  if (!valid(current)) return '';
  const now = `${Math.round(Number(current.state))} ${current.attributes?.unit_of_measurement ?? ''}`.trim();
  return valid(target) && Number(target.state) > 0 ? `${now} (target ${Math.round(Number(target.state))})` : now;
}

class BambuLiveActivityPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    // Only fixed markup enters innerHTML. Entity values always use textContent.
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; min-height:100%; color:var(--primary-text-color,#212121); background:var(--primary-background-color,#fafafa);
          --accent:#00ae42; --muted:var(--secondary-text-color,#666);
          --accent-text:color-mix(in srgb,var(--accent) 72%,var(--primary-text-color,#212121)); }
        main { box-sizing:border-box; max-width:1080px; margin-inline:auto; container-type:inline-size;
          padding:8px max(16px,env(safe-area-inset-right)) calc(32px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left)); }
        [hidden] { display:none !important; }
        header { display:flex; align-items:center; gap:4px; min-height:48px; margin-block-end:8px; }
        h1 { flex:1; min-width:0; margin:0; font-size:20px; font-weight:600; line-height:1.25; overflow-wrap:anywhere; }
        h2, h3, p { margin:0; }
        h3 { margin-block-end:12px; font-size:16px; font-weight:600; }
        .cards, .side { display:flex; flex-direction:column; gap:12px; min-width:0; }
        .side:not(:has(> section:not([hidden]))) { display:none; }
        section { box-sizing:border-box; padding:16px; min-width:0; border-radius:var(--ha-card-border-radius,12px);
          border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--divider-color,#ddd));
          background:var(--ha-card-background,var(--card-background-color,#fff)); }

        /* The part itself is the progress display: it gains colour from the plate up. */
        .overview { display:grid; grid-template-columns:auto minmax(0,1fr); gap:16px; align-items:center; }
        .art { position:relative; width:clamp(88px,28cqi,132px); aspect-ratio:1; border-radius:8px; overflow:hidden;
          background:var(--secondary-background-color,#f1f2f3); }
        .art img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }
        .art .unprinted { filter:grayscale(1); opacity:.28; }
        .art .printed { clip-path:inset(calc(100% - var(--done,100%)) 0 0 0); transition:clip-path .6s ease; }
        .job { min-width:0; }
        .art[hidden] ~ .job { grid-column:1 / -1; }
        .pill { display:inline-flex; align-items:center; gap:8px; font-size:15px; font-weight:600; color:var(--tone,var(--muted)); }
        .pill::before { content:""; width:8px; height:8px; border-radius:50%; background:currentColor; }
        .pill:is([data-status="running"],[data-status="finish"]) { --tone:var(--accent-text); }
        .pill:is([data-status="pause"],[data-status="prepare"],[data-status="slicing"]) {
          --tone:color-mix(in srgb,var(--warning-color,#e69100) 70%,var(--primary-text-color,#212121)); }
        .pill[data-status="failed"] { --tone:var(--error-color,#c62828); }
        .title { margin-block-start:4px; font-size:clamp(18px,3.4cqi,28px); font-weight:600; line-height:1.25; text-wrap:balance;
          overflow-wrap:anywhere; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3; overflow:hidden; }
        .timing { grid-column:1 / -1; min-width:0; font-variant-numeric:tabular-nums; }
        .row { display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:4px 16px; }
        .percent { font-size:clamp(36px,7cqi,56px); font-weight:700; line-height:1; letter-spacing:-.02em; }
        .left { font-size:clamp(18px,3cqi,24px); font-weight:600; }
        .row.minor { color:var(--muted); font-size:15px; }
        progress { display:block; width:100%; height:12px; margin-block:12px; appearance:none;
          border:0; border-radius:6px; overflow:hidden; background:var(--divider-color,#ddd); }
        progress::-webkit-progress-bar { background:var(--divider-color,#ddd); }
        progress::-webkit-progress-value { background:var(--accent); border-radius:6px; transition:width .6s ease; }
        progress::-moz-progress-bar { background:var(--accent); border-radius:6px; }

        .warnings { border-color:var(--error-color,#c62828); }
        .warnings h3 { color:var(--error-color,#c62828); }
        ul { margin:0; padding-inline-start:20px; }
        li { overflow-wrap:anywhere; }
        li + li { margin-block-start:8px; }

        .actions { display:flex; flex-wrap:wrap; gap:8px; }
        .actions button { flex:1 1 120px; }
        button, select { box-sizing:border-box; font:inherit; font-weight:600; min-height:48px; min-width:0; max-width:100%; padding:8px 16px;
          border:1px solid transparent; border-radius:10px; cursor:pointer; color:inherit;
          background:var(--secondary-background-color,#f1f2f3); touch-action:manipulation; transition:background .15s,border-color .15s; }
        @media (hover:hover) { button:hover:not(:disabled), select:hover:not(:disabled) { border-color:var(--accent); } }
        button:active:not(:disabled) { background:color-mix(in srgb,var(--accent) 18%,transparent); }
        button:focus-visible, select:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
        button:disabled, select:disabled { opacity:.45; cursor:default; }
        button[data-control="stop"] { color:var(--error-color,#b00020); }
        button[aria-pressed="true"] { background:color-mix(in srgb,var(--accent) 16%,transparent); border-color:var(--accent); }
        label { display:flex; align-items:center; justify-content:space-between; gap:16px; }
        .actions:has(> :not([hidden])) + label { margin-block-start:12px; }
        select { flex:0 1 200px; text-transform:capitalize; }
        .action-result:empty { display:none; }
        .action-result { margin-block-start:12px; color:var(--muted); font-size:14px; }
        .plug { display:flex; align-items:center; justify-content:space-between; gap:16px; }
        .plug h3 { margin-block-end:4px; }
        .plug-line { display:flex; flex-wrap:wrap; gap:0 12px; color:var(--muted); font-variant-numeric:tabular-nums; }
        .switch { flex:none; position:relative; width:72px; height:48px; padding:0; border:0; background:none; }
        .switch:active:not(:disabled) { background:none; }
        .switch::before { content:""; position:absolute; inset:6px 4px; border-radius:18px; background:var(--divider-color,#ccc); transition:background .2s; }
        .switch::after { content:""; position:absolute; inset-block-start:10px; inset-inline-start:8px; width:28px; height:28px; border-radius:50%;
          background:#fff; box-shadow:0 1px 2px #0005; transition:transform .2s; }
        .switch[aria-checked="true"]::before { background:var(--accent); }
        .switch[aria-checked="true"]::after { transform:translateX(28px); }
        .switch:dir(rtl)[aria-checked="true"]::after { transform:translateX(-28px); }

        dl { margin:0; }
        dl > div { display:flex; justify-content:space-between; gap:16px; padding-block:10px; }
        dl > div + div { border-block-start:1px solid var(--divider-color,#ddd); }
        dl > div:last-child { padding-block-end:0; }
        dt { flex:none; color:var(--muted); }
        dd { margin:0; min-width:0; font-weight:600; text-align:end; overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
        dd::first-letter { text-transform:uppercase; }

        @container (min-width:600px) {
          header { margin-block-end:12px; }
          h1 { font-size:24px; }
          .cards, .side { gap:16px; }
          section { padding:20px; }
          .overview { grid-template-columns:clamp(180px,30cqi,300px) minmax(0,1fr); gap:20px clamp(20px,4cqi,40px); padding:clamp(20px,3cqi,32px); }
          .art { grid-row:1 / 3; width:100%; }
          .job { align-self:end; }
          .timing { grid-column:2; align-self:start; }
          .art[hidden] ~ .timing { grid-column:1 / -1; }
          /* Flex, not fixed columns: whichever cards exist share the full width. */
          .cards { flex-flow:row wrap; align-items:flex-start; }
          .cards > * { flex:1 1 280px; }
          .cards > :is(.overview,.warnings) { flex-basis:100%; }
        }
        @media (prefers-reduced-motion:reduce) { * { transition:none !important; } .art .printed { transition:none; } }
      </style>
      <main>
        <header><ha-menu-button></ha-menu-button><h1>Printer dashboard</h1></header>
        <div class="cards">
          <section class="overview" aria-labelledby="print-heading">
            <div class="art" hidden><img class="unprinted" alt=""><img class="printed" alt=""></div>
            <div class="job">
              <span class="message pill" role="status"></span>
              <h2 class="title" id="print-heading"></h2>
            </div>
            <div class="timing">
              <div class="row"><span class="percent"></span><span class="left"><span class="remaining"></span> left</span></div>
              <progress max="100" aria-label="Print progress"></progress>
              <div class="row minor"><span class="layer"></span><span class="ends">Finishes at <span class="finish"></span></span></div>
            </div>
          </section>
          <section class="warnings" hidden><h3>Printer warnings</h3><ul></ul></section>
          <div class="side">
            <section class="controls" hidden><h3>Controls</h3>
              <div class="actions">
                <button type="button" data-control="pause">Pause</button>
                <button type="button" data-control="resume">Resume</button>
                <button type="button" data-control="stop">Stop print</button>
                <button type="button" data-control="chamber_light">Light</button>
              </div>
              <label class="speed">Print speed <select></select></label>
              <p class="action-result" role="status"></p>
            </section>
            <section class="plug" hidden>
              <div><h3>Smart plug</h3><div class="plug-line"><span class="plug-state"></span><span class="plug-power"></span></div></div>
              <button type="button" class="switch" role="switch" data-control="plug" aria-label="Printer power"></button>
            </section>
          </div>
          <section class="details" hidden><h3>Printer details</h3><dl></dl></section>
        </div>
      </main>`;
    this.shadowRoot.querySelector('.printed').addEventListener('error', event => {
      event.target.parentElement.hidden = true;
    });
    this.shadowRoot.querySelector('.actions').addEventListener('click', event => {
      const key = event.target.closest('button')?.dataset.control;
      if (!key || (key === 'stop' && !window.confirm('Stop this print? It cannot be resumed.'))) return;
      void this._runControl(key);
    });
    this.shadowRoot.querySelector('.switch').addEventListener('click', () => {
      const entities = this._panel?.config?.entities ?? {};
      const on = this._hass?.states[entities.plug]?.state === 'on';
      const printing = ['printing', 'running', 'paused', 'pause', 'preparing', 'prepare']
        .includes(this._hass?.states[entities.print_status]?.state);
      if (on && printing && !window.confirm('A print is in progress. Cut power to the printer?')) return;
      void this._runControl('plug');
    });
    this.shadowRoot.querySelector('select').addEventListener('change', event => {
      void this._runControl('speed', event.target.value);
    });
  }

  set hass(value) { this._hass = value; this._render(); }
  set panel(value) { this._panel = value; this._render(); }
  set narrow(value) { this._narrow = value; this._render(); }

  connectedCallback() {
    this._render();
    // Local display clock only: no HA service calls, polling or notifications.
    this._clock = setInterval(() => this._render(), 60000);
  }

  disconnectedCallback() { clearInterval(this._clock); }

  _render() {
    const config = this._panel?.config;
    if (!config || !this._hass) return;
    const view = presentation(this._hass.states, config.entities, Date.now(),
      this._hass.locale?.language || 'en', this._hass.config?.time_zone || 'UTC');
    this.shadowRoot.querySelector('h1').textContent = config.printer_name || 'Printer dashboard';
    const menu = this.shadowRoot.querySelector('ha-menu-button');
    menu.hass = this._hass;
    menu.narrow = Boolean(this._narrow);
    for (const key of ['title', 'percent', 'message', 'remaining', 'finish']) {
      this.shadowRoot.querySelector(`.${key}`).textContent = view[key];
    }
    const root = this.shadowRoot;
    if (view.title === '—') {
      root.querySelector('.title').textContent = view.message === 'Printer unavailable' ? 'Check the printer connection'
        : view.status === 'idle' ? 'No print running' : 'Untitled print';
    }
    root.querySelector('.left').hidden = view.remaining === '—';
    root.querySelector('.ends').hidden = view.finish === '—';
    const layers = ['current_layer', 'total_layers'].map(key => this._hass.states[config.entities[key]]?.state)
      .filter(layer => Number(layer) > 0);
    root.querySelector('.layer').textContent = layers.length === 2 ? `Layer ${layers.join(' of ')}` : '';
    root.querySelector('.timing').hidden = view.percent === '—' && view.remaining === '—';
    root.querySelector('.percent').hidden = view.percent === '—';
    this._renderArt(config.entities, view);
    const progress = root.querySelector('progress');
    progress.hidden = view.percent === '—';
    progress.value = view.progress;
    this.shadowRoot.querySelector('.message').dataset.status = view.status;
    this._renderPrinter(config.entities, view.status);
    this._renderPlug(config.entities);
  }
  _renderArt(entities, view) {
    const art = this.shadowRoot.querySelector('.art');
    const src = coverUrl(this._hass, entities.cover);
    if (src !== this._cover) {
      this._cover = src;
      art.hidden = !src;
      for (const image of art.children) src ? image.src = src : image.removeAttribute('src');
    }
    art.style.setProperty('--done', view.percent === '—' ? '100%' : view.percent);
  }
  _renderPlug(entities) {
    const root = this.shadowRoot;
    const plug = this._hass.states[entities.plug];
    const power = this._hass.states[entities.plug_power];
    root.querySelector('.plug').hidden = !plug;
    if (!plug) return;
    const on = plug.state === 'on';
    const unavailable = plug.state === 'unavailable';
    root.querySelector('.plug-state').textContent = unavailable ? 'Unavailable' : on ? 'On' : 'Off';
    const watts = Number(power?.state);
    root.querySelector('.plug-power').textContent = on && Number.isFinite(watts) && power?.state !== ''
      ? `${watts} ${power.attributes?.unit_of_measurement ?? 'W'}` : '';
    const toggle = root.querySelector('.switch');
    toggle.setAttribute('aria-checked', String(on));
    toggle.disabled = Boolean(this._commandPending) || unavailable;
  }
  _renderPrinter(entities, status) {
    const root = this.shadowRoot;
    const states = this._hass.states;
    const state = key => states[entities[key]];
    const value = key => {
      const entry = state(key);
      return entry && !['unknown', 'unavailable', 'none'].includes(entry.state) ? entry.state : '';
    };
    const pretty = text => text.replaceAll('_', ' ');
    const details = [
      ['Stage', pretty(value('stage'))],
      ['Filament', value('filament')],
      ['AMS', pretty(value('ams_status'))],
      ['Nozzle', temperature(state('nozzle_temp'), state('nozzle_target'))],
      ['Bed', temperature(state('bed_temp'), state('bed_target'))],
      ['Maintenance', pretty(value('maintenance'))],
    ].filter(([, text]) => text);
    root.querySelector('.details').hidden = !details.length;
    root.querySelector('.details dl').replaceChildren(...details.map(([label, text]) => {
      const row = document.createElement('div');
      const term = document.createElement('dt');
      const desc = document.createElement('dd');
      term.textContent = label;
      desc.textContent = text;
      row.append(term, desc);
      return row;
    }));

    const errors = state('hms')?.attributes?.errors;
    const warnings = Array.isArray(errors) && value('hms') ? errors.filter(error => error?.code) : [];
    root.querySelector('.warnings').hidden = !warnings.length;
    root.querySelector('ul').replaceChildren(...warnings.map(error => {
      const item = document.createElement('li');
      item.textContent = `${error.code} · ${error.description || error.severity || 'Check printer'}`;
      return item;
    }));

    const active = ['running', 'pause', 'prepare', 'slicing'].includes(status);
    const enabled = { pause: status === 'running', resume: status === 'pause', stop: active, chamber_light: true };
    for (const button of root.querySelectorAll('.actions [data-control]')) {
      const key = button.dataset.control;
      // Pause and Resume share one slot; only the usable one shows.
      button.hidden = !entities[key] || (key === 'resume' && entities.pause && status !== 'pause')
        || (key === 'pause' && entities.resume && status === 'pause');
      button.disabled = Boolean(this._commandPending) || !state(key) || state(key).state === 'unavailable' || !enabled[key];
    }
    const light = root.querySelector('[data-control="chamber_light"]');
    light.setAttribute('aria-pressed', String(value('chamber_light') === 'on'));
    const speed = root.querySelector('select');
    const options = state('speed')?.attributes?.options ?? [];
    root.querySelector('.speed').hidden = !entities.speed;
    if ([...speed.options].map(option => option.value).join() !== options.join()) {
      speed.replaceChildren(...options.map(option => new Option(pretty(option), option)));
    }
    speed.value = value('speed');
    speed.disabled = Boolean(this._commandPending) || !options.length || !value('speed');
    root.querySelector('.controls').hidden = !Object.keys(enabled).some(key => entities[key]) && !entities.speed;
  }

  async _runControl(key, option) {
    const entities = this._panel?.config?.entities ?? {};
    const id = entities[key];
    if (!id || this._commandPending || this._hass.states[id]?.state === 'unavailable') return;
    const result = this.shadowRoot.querySelector('.action-result');
    this._commandPending = true;
    this._render();
    try {
      if (key === 'speed') {
        if (!this._hass.states[id]?.attributes?.options?.includes(option)) return;
        await this._hass.callService('select', 'select_option', { entity_id: id, option });
      } else if (key === 'plug') {
        await this._hass.callService('switch', 'toggle', { entity_id: id });
      } else if (key === 'chamber_light') {
        await this._hass.callService('light', 'toggle', { entity_id: id });
      } else {
        await this._hass.callService('button', 'press', { entity_id: id });
      }
      result.textContent = 'Command sent.';
    } catch {
      result.textContent = 'Command failed. Check the printer connection.';
    } finally {
      this._commandPending = false;
      this._render();
    }
  }

}

if (!customElements.get('bambu-live-activity-panel')) {
  customElements.define('bambu-live-activity-panel', BambuLiveActivityPanel);
}
