import assert from 'node:assert/strict';
import { test } from 'node:test';
globalThis.HTMLElement = class {};
// The panel's reply timers run for seconds; tests fire them by hand.
const timers = [];
globalThis.setTimeout = callback => timers.push(callback);
let Panel;
globalThis.customElements = { get() {}, define(_name, implementation) { Panel = implementation; } };
const { presentation, coverUrl, degrees, temperatureLabel, bedAdvice } = await import('../custom_components/bambu_live_activity/frontend/panel.js');

const entities = Object.fromEntries(['print_status','print_progress','end_time','remaining_time','model_name'].map(k => [k, k]));
const now = Date.parse('2026-11-06T10:00:00Z');
const states = {
  print_status: { state: 'running' }, print_progress: { state: '47' },
  end_time: { state: '2026-11-06T10:09:00Z' }, remaining_time: { state: '0.15', attributes: { unit_of_measurement: 'h' } },
  model_name: { state: 'cone-customised' },
};

test('same print data, live countdown without a push', () => {
  const result = presentation(states, entities, now, 'en', 'UTC');
  assert.equal(result.title, 'cone-customised');
  assert.equal(result.percent, '47%');
  assert.equal(result.message, 'Printing');
  assert.equal(result.finish, '10:09');
  assert.equal(result.remaining, '9m');
  assert.equal(presentation(states, entities, now + 120000, 'en', 'UTC').remaining, '7m');
});

test('unknowns stay readable and finite', () => {
  const result = presentation({}, entities, now, 'en', 'UTC');
  assert.equal(result.title, 'Check the printer connection');
  assert.equal(result.percent, '—');
  assert.equal(result.progress, 0);
  assert.equal(result.message, 'Printer unavailable');
});

test('pause, completion and error render without controls', () => {
  for (const [status, message] of [['pause','Paused'],['finish','Finished'],['failed','Print failed'],['idle','Idle']]) {
    assert.equal(presentation({...states, print_status:{state:status}},entities,now,'en','UTC').message, message);
  }
});

test('remaining-time fallback respects units and rejects nonfinite values', () => {
  const fallback = {...states, end_time:{state:'unavailable'}};
  assert.equal(presentation(fallback,entities,now,'en','UTC').remaining,'9m');
  fallback.remaining_time = {state:'Infinity',attributes:{unit_of_measurement:'h'}};
  assert.equal(presentation(fallback,entities,now,'en','UTC').remaining,'—');
});

test('printer text remains data rather than markup', () => {
  const title = '<img src=x onerror=alert(1)>';
  assert.equal(presentation({...states,model_name:{state:title}},entities,now,'en','UTC').title,title);
});

test('Bambuddy paused state shows minutes and layer controls can target its entities', async () => {
  const paused = { ...states, print_status: { state: 'paused' }, end_time: { state: 'unknown' } };
  const view = presentation(paused, entities, now, 'en', 'UTC');
  assert.equal(view.status, 'pause');
  assert.equal(view.remaining, '9m');

  const calls = [];
  const panel = Object.create(Panel.prototype);
  panel._panel = { config: { entities: { resume: 'button.renamed_resume', speed: 'select.renamed_speed', chamber_light: 'light.printer' } } };
  panel._hass = {
    states: { 'button.renamed_resume': { state: 'unknown' }, 'select.renamed_speed': { state: 'normal', attributes: { options: ['normal', 'silent'] } }, 'light.printer': { state: 'on' } },
    callService: async (...args) => calls.push(args.slice(0, 3)),
  };
  panel._render = () => {};
  panel.shadowRoot = { querySelector: () => ({}) };
  await panel._runControl('resume');
  await panel._runControl('speed', 'invalid');
  await panel._runControl('speed', 'silent');
  await panel._runControl('chamber_light');
  assert.deepEqual(calls, [
    ['button', 'press', { entity_id: 'button.renamed_resume' }],
    ['select', 'select_option', { entity_id: 'select.renamed_speed', option: 'silent' }],
    ['light', 'turn_off', { entity_id: 'light.printer' }],
  ]);
});

test('smart plug toggles through its switch entity', async () => {
  const calls = [];
  const panel = Object.create(Panel.prototype);
  panel._panel = { config: { entities: { plug: 'switch.plug' } } };
  panel._hass = { states: { 'switch.plug': { state: 'off' } }, callService: async (...args) => calls.push(args.slice(0, 3)) };
  panel._render = () => {};
  panel.shadowRoot = { querySelector: () => ({}) };
  await panel._runControl('plug');
  assert.deepEqual(calls, [['switch', 'turn_on', { entity_id: 'switch.plug' }]]);
});

test('cover URL changes with the image and disappears when unavailable', () => {
  const cover = { state: '2026-11-06T10:00:00+00:00', attributes: { entity_picture: '/api/image_proxy/image.c?token=a' } };
  const hass = { states: { 'image.c': cover } };
  assert.equal(coverUrl(hass, 'image.c'), '/api/image_proxy/image.c?token=a&state=2026-11-06T10%3A00%3A00%2B00%3A00');
  cover.state = 'unavailable';
  assert.equal(coverUrl(hass, 'image.c'), '');
  assert.equal(coverUrl(hass, undefined), '');
});

test('temperatures round and reject unusable states', () => {
  assert.equal(degrees({ state: '59.96' }), '60°');
  assert.equal(degrees({ state: 'unavailable' }), '');
  assert.equal(degrees({ state: '' }), '');
  assert.equal(degrees(undefined), '');
});

test('temperature label says heating only while clearly below target', () => {
  assert.equal(temperatureLabel('Bed', { state: '31' }, { state: '60' }), 'Bed, heating to 60°');
  assert.equal(temperatureLabel('Bed', { state: '58.4' }, { state: '60' }), 'Bed, target 60°');
  assert.equal(temperatureLabel('Bed', { state: '31' }, { state: '0' }), 'Bed');
  assert.equal(temperatureLabel('Bed', { state: '31' }, undefined), 'Bed');
});

test('stop needs a running print and a yes that still applies', async () => {
  const run = async (answer, before, after = before) => {
    const calls = [];
    const panel = Object.create(Panel.prototype);
    panel._printing = before;
    panel._confirm = async () => { panel._printing = after; return answer; };
    panel._runControl = async key => calls.push(key);
    await panel._request('stop');
    return calls;
  };
  assert.deepEqual(await run(true, true), ['stop']);
  assert.deepEqual(await run(false, true), []);
  assert.deepEqual(await run(true, false), []);
  assert.deepEqual(await run(true, true, false), []);
});

test('a failed command says what failed', async () => {
  const said = [];
  const panel = Object.create(Panel.prototype);
  panel._panel = { config: { entities: { pause: 'button.pause' } } };
  panel._hass = { states: { 'button.pause': { state: 'unknown' } }, callService: async () => { throw new Error('offline'); } };
  panel._render = () => {};
  panel._say = (...args) => said.push(args);
  await panel._runControl('pause');
  assert.deepEqual(said.at(-1), ['Unable to pause the print. Check the printer connection, then try again.']);
  assert.equal(panel._awaiting('pause'), false);
});

test('a command stays open until the printer reports a change', async () => {
  const said = [];
  const calls = [];
  const panel = Object.create(Panel.prototype);
  const light = state => ({ states: { 'light.p': { state } }, callService: async (...args) => calls.push(args.slice(0, 3)) });
  panel._panel = { config: { entities: { chamber_light: 'light.p' } } };
  panel._hass = light('off');
  panel._render = () => {};
  panel._say = text => said.push(text);
  await panel._runControl('chamber_light');
  await panel._runControl('chamber_light');
  assert.equal(calls.length, 1);
  assert.equal(panel._sent.chamber_light.to, 'on');
  panel._hass = light('on');
  assert.equal(panel._awaiting('chamber_light'), false);
  await panel._runControl('chamber_light');
  timers.at(-1)();
  assert.equal(panel._awaiting('chamber_light'), false);
  assert.match(said.at(-1), /^No response yet/);
});

test('finished prints say whether the bed has cooled', () => {
  assert.match(bedAdvice({ state: '52.3' }), /still 52°/);
  assert.match(bedAdvice({ state: '28' }), /Ready to remove/);
  assert.equal(bedAdvice({ state: 'unavailable' }), '');
});

test('finish names the day once it is not today', () => {
  const at = end => presentation({ ...states, end_time: { state: end } }, entities, now, 'en', 'UTC').day;
  assert.equal(at('2026-11-06T23:59:00Z'), '');
  assert.equal(at('2026-11-07T03:10:00Z'), 'tomorrow');
  assert.equal(at('2026-11-08T03:10:00Z'), 'Sunday');
  assert.match(presentation(states, entities, now, 'en', 'UTC', 'h12').finish, /^10:09\sAM$/);
});

test('an unreachable printer is explained by its plug', () => {
  const keys = { ...entities, plug: 'plug' };
  const status = (print, plug) => presentation({ print_status: { state: print }, plug }, keys, now).status;
  assert.equal(status('offline', { state: 'off' }), 'off');
  assert.equal(status('unavailable', { state: 'on', last_changed: '2026-11-06T09:59:00Z' }), 'starting');
  assert.equal(status('unavailable', { state: 'on', last_changed: '2026-11-06T09:00:00Z' }), 'unavailable');
  assert.equal(status('running', { state: 'off' }), 'running');
});

test('switches without a known state do nothing', async () => {
  for (const state of ['unknown', 'unavailable']) {
    const calls = [];
    const panel = Object.create(Panel.prototype);
    panel._panel = { config: { entities: { plug: 'switch.p', chamber_light: 'light.p' } } };
    panel._hass = { states: { 'switch.p': { state }, 'light.p': { state } }, callService: async (...args) => calls.push(args) };
    panel._render = () => {};
    panel._say = () => {};
    await panel._runControl('plug');
    await panel._runControl('chamber_light');
    assert.deepEqual(calls, []);
  }
});
