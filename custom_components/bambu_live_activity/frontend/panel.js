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

class BambuLiveActivityPanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    // Only fixed markup enters innerHTML. Entity values always use textContent.
    this.shadowRoot.innerHTML = `
      <style>
        :host { display:block; color:var(--primary-text-color,#212121); --accent:#00ae42; --muted:var(--secondary-text-color,#666); }
        main { box-sizing:border-box; max-width:1120px; margin-inline:auto; padding:16px clamp(16px,4%,44px) 40px; container-type:inline-size; }
        header { display:flex; align-items:center; gap:4px; margin-block-end:20px; }
        h1 { margin:0; font-size:clamp(22px,4vw,30px); font-weight:700; letter-spacing:.01em; line-height:1.2; overflow-wrap:anywhere; }
        .cards { display:grid; grid-template-columns:minmax(0,1fr); gap:16px; }
        section { padding:20px 22px; border-radius:var(--ha-card-border-radius,16px); min-width:0;
          border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--divider-color,#ddd));
          background:var(--ha-card-background,var(--card-background-color,#fff));
          box-shadow:none; }
        section[hidden], button[hidden], label[hidden], .pill[hidden] { display:none; }
        h2 { margin:0 0 14px; font-size:17px; font-weight:600; color:var(--primary-text-color,#212121); }
        .heading { display:flex; align-items:center; justify-content:space-between; gap:8px 16px; flex-wrap:wrap; margin-block-end:12px; }
        .heading h2 { margin:0; }
        .pill { display:inline-flex; align-items:center; gap:7px; padding:2px 0; font-size:17px; font-weight:600;
          background:none; color:var(--tone,var(--muted)); }
        .pill::before { content:""; width:8px; height:8px; border-radius:50%; background:currentColor; }
        .pill[data-status="running"] { --tone:var(--accent); }
        .pill[data-status="finish"]::before { content:'✓'; width:auto; height:auto; background:none; }
        .pill[data-status="running"]::before { animation:pulse 1.6s ease-in-out infinite; }
        .pill[data-status="pause"], .pill[data-status="prepare"], .pill[data-status="slicing"] { --tone:var(--warning-color,#e69100); }
        .pill[data-status="finish"] { --tone:var(--accent); }
        .pill[data-status="failed"] { --tone:var(--error-color,#c62828); }
        @keyframes pulse { 50% { opacity:.3; } }
        @media (prefers-reduced-motion:reduce) { .pill::before { animation:none !important; } }
        .title { margin:0 0 20px; font-size:clamp(18px,3vw,24px); font-weight:600; overflow-wrap:anywhere; }
        dl { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; margin:0; }
        dl > div { padding:12px 14px; border-radius:12px; background:var(--secondary-background-color,#f4f5f6); min-width:0; }
        .metrics > div { padding:0; background:none; }
        .metrics { grid-template-columns:repeat(auto-fit,minmax(120px,1fr)); }
        dt { color:var(--muted); font-size:12px; }
        dd { margin:4px 0 0; font-size:16px; font-weight:600; overflow-wrap:anywhere; font-variant-numeric:tabular-nums; }
        .metrics dd { font-size:22px; font-weight:600; }
        .metrics .percent { font-size:44px; line-height:1; font-weight:700; color:var(--accent); }
        .metrics .percent::after { content:''; }
        progress { display:block; width:100%; height:14px; margin-block-start:20px; appearance:none;
          border:0; border-radius:12px; overflow:hidden; background:var(--divider-color,#ddd); }
        progress::-webkit-progress-bar { background:var(--divider-color,#ddd); }
        progress::-webkit-progress-value { background:var(--accent); border-radius:12px; transition:width .6s ease; }
        progress::-moz-progress-bar { background:var(--accent); border-radius:12px; }
        progress[hidden] { display:none; }
        ul { margin:0; padding-inline-start:20px; }
        li { overflow-wrap:anywhere; }
        li + li { margin-block-start:8px; }
        .warnings { border-color:var(--error-color,#c62828); }
        .actions { display:flex; gap:10px; flex-wrap:wrap; }
        button, select { box-sizing:border-box; font:inherit; font-weight:500; min-height:44px; max-width:100%; padding:6px 16px;
          border:1.5px solid var(--divider-color,#ccc); border-radius:999px; cursor:pointer;
          background:transparent; color:inherit; transition:background .15s,border-color .15s; }
        button:hover:not(:disabled) { border-color:var(--accent); color:var(--accent); }
        button:focus-visible, select:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
        button:disabled, select:disabled { opacity:.45; cursor:default; }
        button[data-control="stop"] { color:var(--error-color,#b00020); }
        button[aria-pressed="true"] { background:color-mix(in srgb,var(--accent) 14%,transparent); border-color:var(--accent); color:var(--accent); }
        label { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-block-start:16px; color:var(--muted); }
        .action-result:empty { display:none; }
        .action-result { margin:12px 0 0; color:var(--muted); font-size:13px; }
        .plug-row { display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap; }
        .plug-state { font-size:22px; font-weight:700; }
        .plug-power { margin-block-start:2px; color:var(--muted); font-variant-numeric:tabular-nums; }
        .switch { position:relative; width:64px; min-height:36px; height:36px; padding:0; border-radius:18px; }
        .switch::after { content:""; position:absolute; inset-block-start:3px; inset-inline-start:3px; width:28px; height:28px; border-radius:50%;
          background:var(--primary-text-color,#444); opacity:.55; transition:transform .2s; }
        .switch[aria-checked="true"] { background:var(--accent); border-color:var(--accent); }
        .switch[aria-checked="true"]::after { transform:translateX(28px); background:#fff; opacity:1; }
        .switch:dir(rtl)[aria-checked="true"]::after { transform:translateX(-28px); }
        @container (min-width:680px) {
          .cards { grid-template-columns:minmax(0,1fr) minmax(0,1fr); }
          .overview, .warnings { grid-column:1 / -1; }
        }
      </style>
      <main>
        <header><ha-menu-button></ha-menu-button><h1>Printer dashboard</h1></header>
        <div class="cards">
          <section class="overview" aria-labelledby="print-heading">
            <div class="heading"><h2 id="print-heading">Print overview</h2><span class="message pill" role="status"></span></div>
            <p class="title"></p>
            <dl class="metrics">
              <div><dt>Progress</dt><dd class="percent"></dd></div>
              <div><dt>Time left</dt><dd class="remaining"></dd></div>
              <div><dt>Estimated finish</dt><dd class="finish"></dd></div>
            </dl>
            <progress max="100" aria-label="Print progress"></progress>
          </section>
          <section class="controls" hidden><h2>Controls</h2>
            <div class="actions">
              <button type="button" data-control="pause">Pause</button>
              <button type="button" data-control="resume">Resume</button>
              <button type="button" data-control="stop">Stop print</button>
              <button type="button" data-control="chamber_light">Light</button>
            </div>
            <label class="speed">Print speed <select></select></label>
            <p class="action-result" role="status"></p>
          </section>
          <section class="plug" hidden><h2>Smart plug</h2>
            <div class="plug-row">
              <div><div class="plug-state"></div><div class="plug-power"></div></div>
              <button type="button" class="switch" role="switch" data-control="plug" aria-label="Printer power"></button>
            </div>
          </section>
          <section class="details" hidden><h2>Printer details</h2><dl></dl></section>
          <section class="warnings" hidden><h2>Printer warnings</h2><ul></ul></section>
        </div>
      </main>`;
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
    const progress = this.shadowRoot.querySelector('progress');
    progress.hidden = view.percent === '—';
    progress.value = view.progress;
    this.shadowRoot.querySelector('.message').dataset.status = view.status;
    this._renderPrinter(config.entities, view.status);
    this._renderPlug(config.entities);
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
      ['Layer', [value('current_layer'), value('total_layers')].filter(Boolean).join(' / ')],
      ['Filament', value('filament')],
      ['AMS', pretty(value('ams_status'))],
      ['Nozzle', value('nozzle_temp') && `${value('nozzle_temp')} ${state('nozzle_temp').attributes.unit_of_measurement ?? ''}`],
      ['Bed', value('bed_temp') && `${value('bed_temp')} ${state('bed_temp').attributes.unit_of_measurement ?? ''}`],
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
      button.hidden = !entities[key];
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
