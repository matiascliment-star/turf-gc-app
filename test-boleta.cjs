const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const html = readFileSync(join(__dirname, 'index.html'), 'utf8');
const program = html.slice(html.indexOf('let BOLETA = {}'), html.indexOf('async function cargarDia'));
const A = '2026-12-20';
const B = '2026-12-21';
const row = m => ({1: [{m, n: m}]});
const ok = {ok: true, status: 201};

function app(data = new Map()){
  const elements = {fecha: {value: A}, boletaBar: {style: {}}, boletaFab: {style: {}}};
  const element = {dataset: {}, classList: {toggle(){}}};
  const request = (list, payload) => new Promise((resolve, reject) => list.push({...payload, resolve, reject}));
  const reads = [], saves = [];
  const context = vm.createContext({
    document: {getElementById: id => elements[id], body: {style: {}}, querySelectorAll: () => []},
    localStorage: {getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)},
    q: path => request(reads, {path}),
    fetch: (path, options) => request(saves, {path, body: JSON.parse(options.body)[0]}),
    SB: '/rest/', KEY: 'prueba',
    event: {stopPropagation(){}, preventDefault(){}, currentTarget: element}
  });
  vm.runInContext(program, context);
  const run = code => vm.runInContext(code, context);
  return {
    data, reads, saves, run,
    load(fecha){ elements.fecha.value = fecha; return run('bLoad()'); },
    toggle(m, fecha){ element.dataset.fecha = fecha; return run(`bTog(event, 1, '${m}', '${m}')`); },
    current: () => JSON.parse(run('JSON.stringify(BOLETA)')),
    bar: () => elements.boletaBar.innerHTML
  };
}

test('dos fechas con respuestas en orden inverso conservan la boleta activa', async () => {
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('copia A'))]]));
  const first = ui.load(A);
  const second = ui.load(B);
  ui.reads[1].resolve([{data: row('B')}]);
  await second;
  ui.reads[0].resolve([{data: row('A')}]);
  await first;
  assert.deepEqual(ui.current(), row('B'));
  assert.deepEqual(JSON.parse(ui.data.get('boleta_' + B)), row('B'));
  assert.deepEqual(JSON.parse(ui.data.get('boleta_' + A)), row('copia A'));
  ui.toggle('botón del programa anterior', A);
  assert.equal(ui.saves.length, 0);
});

test('respuesta rechazada deja pendiente la fecha exacta y permite reintentar tras recargar', async () => {
  const ui = app();
  const reading = ui.load(A);
  ui.toggle('local', A);
  ui.saves[0].resolve({ok: false, status: 403});
  ui.reads[0].resolve([{data: row('anterior')}]);
  await reading;
  assert.deepEqual(ui.current(), row('local'));
  assert.match(ui.bar(), /HTTP 403.*Reintentar/);
  assert.deepEqual(ui.saves[0].body.data, row('local'));

  const reloaded = app(ui.data);
  await reloaded.load(A);
  assert.equal(reloaded.reads.length, 0);
  assert.deepEqual(reloaded.current(), row('local'));
  const retry = reloaded.run('bReintentar()');
  assert.equal(reloaded.saves[0].body.fecha, A);
  assert.deepEqual(reloaded.saves[0].body.data, row('local'));
  reloaded.saves[0].resolve(ok);
  await retry;
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
  assert.doesNotMatch(reloaded.bar(), /Reintentar/);
});

test('serie de ediciones durante el guardado se envía en orden por fecha', async () => {
  const ui = app();
  const reading = ui.load(A);
  ui.toggle('primero', A);
  ui.toggle('segundo', A);
  assert.equal(ui.saves.length, 1);
  assert.match(ui.bar(), /segundo/);
  const otherDate = ui.load(B);
  ui.saves[0].reject(new Error('sin red'));
  ui.reads[0].resolve([{data: {}}]);
  await reading;
  assert.equal(ui.saves.length, 2);
  assert.equal(ui.saves[1].body.fecha, A);
  assert.deepEqual(ui.saves[1].body.data[1].map(x => x.m), ['primero', 'segundo']);
  ui.saves[1].resolve(ok);
  ui.reads[1].resolve([{data: row('B')}]);
  await otherDate;
  assert.deepEqual(ui.current(), row('B'));
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
  assert.doesNotMatch(ui.bar(), /Reintentar/);
});

test('una lectura rechazada conserva la copia local y se puede reintentar', async () => {
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('copia'))]]));
  const reading = ui.load(A);
  ui.reads[0].reject(new Error('sin red'));
  await reading;
  assert.deepEqual(ui.current(), row('copia'));
  assert.match(ui.bar(), /No se pudo leer.*Reintentar/);
  const retry = ui.run('bReintentar()');
  ui.reads[1].resolve([{data: row('remota')}]);
  await retry;
  assert.deepEqual(ui.current(), row('remota'));
  assert.doesNotMatch(ui.bar(), /Reintentar/);
});

test('los scripts completos del HTML compilan', () => {
  for (const [, source] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)){
    new vm.Script(source);
  }
});
