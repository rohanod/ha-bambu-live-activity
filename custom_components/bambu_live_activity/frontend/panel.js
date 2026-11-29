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
        :host { display:block; color:var(--primary-text-color,#212121); }
        main { box-sizing:border-box; max-width:1120px; margin-inline:auto; padding:16px clamp(16px,4%,44px) 32px; container-type:inline-size; }
        header { display:flex; align-items:center; margin-block-end:24px; }
        h1 { margin:0; font-size:clamp(24px,4vw,32px); line-height:1.2; overflow-wrap:anywhere; }
        .cards { display:grid; grid-template-columns:minmax(0,1fr); gap:16px; align-items:start; }
        section { padding:20px; border-radius:var(--ha-card-border-radius,12px);
          border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--divider-color,#ddd));
          background:var(--ha-card-background,var(--card-background-color,#fff)); min-width:0; }
        section[hidden], button[hidden], label[hidden] { display:none; }
        h2 { font-size:17px; margin:0 0 14px; }
        .heading { display:flex; align-items:baseline; justify-content:space-between; gap:8px 16px; flex-wrap:wrap; margin-block-end:8px; }
        .heading h2 { margin:0; }
        .message { font-weight:600; color:var(--secondary-text-color,#555); }
        .title { margin:0 0 16px; font-size:22px; font-weight:600; overflow-wrap:anywhere; }
        dl { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px 16px; margin:0; }
        .metrics { grid-template-columns:repeat(auto-fit,minmax(80px,1fr)); }
        dt { color:var(--secondary-text-color,#555); font-size:13px; }
        dd { margin:4px 0 0; overflow-wrap:anywhere; }
        .metrics dd { font-size:20px; font-weight:600; font-variant-numeric:tabular-nums; }
        progress { display:block; width:100%; height:8px; margin-block-start:16px; appearance:none;
          border:0; border-radius:8px; overflow:hidden; background:var(--divider-color,#ddd); }
        progress::-webkit-progress-bar { background:var(--divider-color,#ddd); }
        progress::-webkit-progress-value { background:var(--primary-color,#007daa); }
        progress::-moz-progress-bar { background:var(--primary-color,#007daa); }
        progress[hidden] { display:none; }
        ul { margin:0; padding-inline-start:20px; }
        li { overflow-wrap:anywhere; }
        li + li { margin-block-start:8px; }
        .actions { display:flex; gap:12px; flex-wrap:wrap; }
        button, select { box-sizing:border-box; font:inherit; min-height:44px; max-width:100%; padding:6px 12px;
          border:1px solid var(--divider-color,#999); border-radius:8px;
          background:var(--secondary-background-color,#f4f5f6); color:inherit; }
        button:disabled, select:disabled { opacity:.55; }
        button[data-control="stop"] { color:var(--error-color,#b00020); }
        label { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin-block-start:16px; }
        .action-result:empty { display:none; }
        @container (min-width:680px) {
          .cards { grid-template-columns:minmax(0,1fr) minmax(0,1fr); }
          .overview, .warnings { grid-column:1 / -1; }
        }
      </style>
      <main>
        <header><ha-menu-button></ha-menu-button><h1>Printer dashboard</h1></header>
        <div class="cards">
          <section class="overview" aria-labelledby="print-heading">
            <div class="heading"><h2 id="print-heading">Print overview</h2><span class="message" role="status"></span></div>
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
          <section class="details" hidden><h2>Printer details</h2><dl></dl></section>
          <section class="warnings" hidden><h2>Printer warnings</h2><ul></ul></section>
        </div>
      </main>`;
    this.shadowRoot.querySelector('.actions').addEventListener('click', event => {
      const key = event.target.closest('button')?.dataset.control;
      if (!key || (key === 'stop' && !window.confirm('Stop this print? It cannot be resumed.'))) return;
      void this._runControl(key);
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
    this._renderPrinter(config.entities, view.status);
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
    for (const button of root.querySelectorAll('[data-control]')) {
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
