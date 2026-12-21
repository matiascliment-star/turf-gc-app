const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const html = readFileSync(join(__dirname, 'index.html'), 'utf8');
const query = html.slice(html.indexOf('const q = '), html.indexOf('const esc = '));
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
  let confirmOverwrite = false;
  const context = vm.createContext({
    document: {getElementById: id => elements[id], body: {style: {}}, querySelectorAll: () => []},
    localStorage: {getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)},
    fetch: (path, options) => {
      if (options.body) return request(saves, {path, body: JSON.parse(options.body)[0]});
      return request(reads, {path, signal: options.signal})
        .then(data => ({ok: true, json: async () => data}));
    },
    AbortController, setTimeout, clearTimeout,
    esc: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;'),
    SB: '/rest/', KEY: 'prueba',
    confirm: () => confirmOverwrite,
    event: {stopPropagation(){}, preventDefault(){}, currentTarget: element}
  });
  vm.runInContext(query + program, context);
  const run = code => vm.runInContext(code, context);
  return {
    data, reads, saves, run,
    allowOverwrite(){ confirmOverwrite = true; },
    click(label){
      const buttons = elements.boletaBar.innerHTML.matchAll(/<button\b[^>]*onclick="([^"]+)"[^>]*>([^<]+)<\/button>/g);
      for (const [, action, text] of buttons){
        if (text === label) return run(action);
      }
      assert.fail(`No aparece el botón «${label}»`);
    },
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

test('la primera lectura pendiente bloquea edición y vaciado hasta conocer la boleta remota', async () => {
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('copia'))]]));
  const reading = ui.load(A);
  ui.toggle('edición antes de leer', A);
  ui.run('bVaciar()');
  assert.equal(ui.saves.length, 0);
  assert.deepEqual(ui.current(), row('copia'));
  assert.match(ui.bar(), /Leyendo la boleta/);
  ui.reads[0].resolve([{data: row('remota')}]);
  await reading;
  ui.toggle('nueva', A);
  assert.deepEqual(ui.saves[0].body.data[1].map(x => x.m), ['remota', 'nueva']);
  ui.saves[0].resolve(ok);
});

test('guardado fallido al cambiar de fecha permite recuperar la boleta local tras recargar', async () => {
  const ui = app();
  const reading = ui.load(A);
  ui.reads[0].resolve([{data: row('anterior')}]);
  await reading;
  ui.toggle('anterior', A); // Vaciar la última línea también deja un pendiente recuperable.
  const otherDate = ui.load(B);
  ui.saves[0].resolve({ok: false, status: 403});
  ui.reads[1].resolve([{data: row('B')}]);
  await otherDate;
  assert.deepEqual(ui.current(), row('B'));
  assert.doesNotMatch(ui.bar(), /Reintentar/);
  await ui.load(A);
  assert.match(ui.bar(), /HTTP 403.*Reintentar/);
  assert.deepEqual(ui.current(), {});
  assert.deepEqual(ui.saves[0].body.data, {});

  const reloaded = app(ui.data);
  await reloaded.load(A);
  assert.equal(reloaded.reads.length, 0);
  assert.deepEqual(reloaded.current(), {});
  const compare = reloaded.click('Reintentar');
  reloaded.reads[0].resolve([{data: row('anterior')}]);
  await compare;
  assert.match(reloaded.bar(), /Boleta en línea[\s\S]*anterior/);
  assert.equal(reloaded.saves.length, 0);
  reloaded.click('Guardar copia local');
  assert.equal(reloaded.saves.length, 0);
  assert.equal(ui.data.get('boleta_pendiente_' + A), '{}');
  assert.match(reloaded.bar(), /Descartar copia local y recuperar en línea/);
  reloaded.allowOverwrite();
  const retry = reloaded.click('Guardar copia local');
  assert.equal(reloaded.saves[0].body.fecha, A);
  assert.deepEqual(reloaded.saves[0].body.data, {});
  reloaded.saves[0].resolve(ok);
  await retry;
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
  assert.doesNotMatch(reloaded.bar(), /Reintentar/);
});

test('serie de ediciones durante el guardado se envía en orden por fecha', async () => {
  const ui = app();
  const reading = ui.load(A);
  ui.reads[0].resolve([]);
  await reading;
  ui.toggle('primero', A);
  ui.toggle('segundo', A);
  assert.equal(ui.saves.length, 1);
  assert.match(ui.bar(), /segundo/);
  const otherDate = ui.load(B);
  ui.saves[0].reject(new Error('sin red'));
  ui.reads[1].resolve([{data: row('B')}]);
  await otherDate;
  assert.equal(ui.saves.length, 2);
  assert.equal(ui.saves[1].body.fecha, A);
  assert.deepEqual(ui.saves[1].body.data[1].map(x => x.m), ['primero', 'segundo']);
  ui.saves[1].resolve(ok);
  await new Promise(setImmediate);
  assert.deepEqual(ui.current(), row('B'));
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
  assert.doesNotMatch(ui.bar(), /Reintentar/);
});

test('una lectura rechazada conserva la copia local y se puede reintentar', async () => {
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('copia'))]]));
  const reading = ui.load(A);
  ui.reads[0].reject(new Error('sin red'));
  await reading;
  assert.equal(ui.saves.length, 0);
  assert.deepEqual(ui.current(), row('copia'));
  assert.match(ui.bar(), /No se pudo leer.*Reintentar/);
  const retry = ui.run('bReintentar()');
  ui.reads[1].resolve([{data: row('remota')}]);
  await retry;
  assert.deepEqual(ui.current(), row('remota'));
  assert.doesNotMatch(ui.bar(), /Reintentar/);
});

test('una lectura que nunca responde habilita la edición local a los seis segundos', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('copia'))]]));
  const reading = ui.load(A);
  t.mock.timers.tick(5999);
  assert.match(ui.bar(), /Leyendo la boleta/);
  ui.toggle('antes del límite', A);
  assert.deepEqual(ui.current(), row('copia'));

  t.mock.timers.tick(1);
  assert.equal(ui.reads[0].signal?.aborted, true);
  await new Promise(setImmediate);
  assert.match(ui.bar(), /No se pudo leer.*Reintentar/);
  await reading;
  assert.deepEqual(ui.current(), row('copia'));
  ui.toggle('anotada', A);
  assert.deepEqual(JSON.parse(ui.data.get('boleta_pendiente_' + A))[1].map(x => x.m), ['copia', 'anotada']);
  assert.equal(ui.saves.length, 0);
});

test('sin red se puede anotar, sacar y vaciar por fecha y descartar la copia sólo después de comparar', async () => {
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('caché'))]]));
  const reading = ui.load(A);
  ui.reads[0].reject(new Error('sin red'));
  await reading;
  ui.toggle('caché', A);
  assert.deepEqual(ui.current(), {});
  ui.toggle('primera', A);
  ui.click('vaciar');
  assert.equal(ui.data.get('boleta_pendiente_' + A), '{}');
  ui.toggle('anotada', A);
  assert.deepEqual(ui.current(), row('anotada'));
  assert.equal(ui.saves.length, 0);
  assert.deepEqual(JSON.parse(ui.data.get('boleta_' + A)), row('caché'));

  const otherDate = ui.load(B);
  ui.reads[1].resolve([{data: row('otra fecha')}]);
  await otherDate;
  assert.deepEqual(ui.current(), row('otra fecha'));
  await ui.load(A);
  const compare = ui.click('Reintentar');
  ui.reads[2].resolve([{data: row('remota')}]);
  await compare;
  assert.match(ui.bar(), /Copia local[\s\S]*anotada[\s\S]*Boleta en línea[\s\S]*remota/);
  assert.deepEqual(ui.current(), row('anotada'));
  assert.deepEqual(JSON.parse(ui.data.get('boleta_pendiente_' + A)), row('anotada'));
  assert.equal(ui.saves.length, 0);
  ui.click('Descartar copia local y recuperar en línea');
  assert.deepEqual(ui.current(), row('remota'));
  assert.deepEqual(JSON.parse(ui.data.get('boleta_' + A)), row('remota'));
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
  assert.equal(ui.saves.length, 0);
  ui.toggle('edición normal', A);
  assert.equal(ui.saves[0].body.fecha, A);
  ui.saves[0].resolve(ok);
});

test('una copia sin lectura se conserva si falla comparar o guardar y sube sólo con confirmación', async () => {
  const ui = app();
  const reading = ui.load(A);
  ui.reads[0].reject(new Error('sin red'));
  await reading;
  ui.toggle('local', A);
  const broken = ui.click('Reintentar');
  ui.reads[1].resolve([{data: {1: [{m: '1'}]}}]);
  await broken;
  assert.match(ui.bar(), /No se pudo leer/);
  assert.doesNotMatch(ui.bar(), /Guardar copia local/);
  assert.equal(ui.saves.length, 0);
  assert.deepEqual(ui.current(), row('local'));
  const compare = ui.click('Reintentar');
  ui.reads[2].resolve([{data: row('remota')}]);
  await compare;
  ui.allowOverwrite();
  const save = ui.click('Guardar copia local');
  ui.toggle('edición durante guardado explícito', A);
  assert.deepEqual(ui.current(), row('local'));
  ui.saves[0].resolve({ok: false, status: 503});
  await save;
  assert.match(ui.bar(), /HTTP 503/);
  assert.deepEqual(JSON.parse(ui.data.get('boleta_pendiente_' + A)), row('local'));
  assert.equal(ui.data.has('boleta_' + A), false);
  const retry = ui.click('Reintentar');
  ui.reads[3].resolve([{data: row('remota actualizada')}]);
  await retry;
  assert.match(ui.bar(), /Boleta en línea[\s\S]*remota actualizada/);
  assert.equal(ui.saves.length, 1);
  const accepted = ui.click('Guardar copia local');
  assert.deepEqual(ui.saves[1].body.data, row('local'));
  assert.equal(ui.saves[1].body.fecha, A);
  ui.saves[1].resolve(ok);
  await accepted;
  assert.deepEqual(JSON.parse(ui.data.get('boleta_' + A)), row('local'));
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
});

test('un día vacío confirmado conserva la copia de respaldo y habilita el guardado normal', async () => {
  for (const response of [[], [{data: null}]]){
    const ui = app(new Map([['boleta_' + A, JSON.stringify(row('respaldo'))]]));
    const reading = ui.load(A);
    ui.reads[0].resolve(response);
    await reading;
    assert.deepEqual(ui.current(), row('respaldo'));
    assert.doesNotMatch(ui.bar(), /No se pudo leer/);
    ui.toggle('nueva', A);
    assert.deepEqual(ui.saves[0].body.data[1].map(x => x.m), ['respaldo', 'nueva']);
    ui.saves[0].resolve(ok);

    const draft = app(new Map([['boleta_pendiente_' + A, JSON.stringify(row('copia sin subir'))]]));
    await draft.load(A);
    const compare = draft.click('Reintentar');
    draft.reads[0].resolve(response);
    await compare;
    assert.match(draft.bar(), /Boleta en línea<\/b><br>vacía/);
    assert.deepEqual(draft.current(), row('copia sin subir'));
    draft.click('Descartar copia local y recuperar en línea');
    assert.deepEqual(draft.current(), {});
    assert.equal(draft.data.has('boleta_pendiente_' + A), false);
    assert.equal(draft.saves.length, 0);
  }
});

test('una boleta remota guardada expresamente vacía reemplaza el respaldo', async () => {
  const ui = app(new Map([['boleta_' + A, JSON.stringify(row('respaldo'))]]));
  const reading = ui.load(A);
  ui.reads[0].resolve([{data: {}}]);
  await reading;
  assert.deepEqual(ui.current(), {});
  assert.equal(ui.data.get('boleta_' + A), '{}');
  assert.doesNotMatch(ui.bar(), /No se pudo leer/);
});

test('una respuesta ilegible muestra error y sólo permite guardar la edición local', async () => {
  for (const response of [null, {}, [null], [{}], [{data: []}], [{data: {1: {}}}], [{data: {}}, {data: {}}]]){
    const ui = app();
    const reading = ui.load(A);
    ui.reads[0].resolve(response);
    await reading;
    assert.match(ui.bar(), /No se pudo leer/);
    ui.toggle('local', A);
    assert.equal(ui.saves.length, 0);
    assert.deepEqual(JSON.parse(ui.data.get('boleta_pendiente_' + A)), row('local'));
  }
});

test('una comparación atrasada queda fuera de fecha y editar la copia invalida la comparación', async () => {
  const ui = app(new Map([['boleta_pendiente_' + A, JSON.stringify(row('local A'))]]));
  await ui.load(A);
  const stale = ui.click('Reintentar');
  const reading = ui.load(B);
  ui.reads[1].resolve([{data: row('remota B')}]);
  await reading;
  ui.reads[0].resolve([{data: row('remota A atrasada')}]);
  await stale;
  assert.deepEqual(ui.current(), row('remota B'));
  assert.doesNotMatch(ui.bar(), /Guardar copia local/);
  await ui.load(A);
  const fresh = ui.click('Reintentar');
  ui.reads[2].resolve([{data: row('remota A')}]);
  await fresh;
  ui.toggle('otra jugada', A);
  assert.doesNotMatch(ui.bar(), /Guardar copia local|Descartar copia local/);
  assert.equal(ui.saves.length, 0);
  assert.deepEqual(ui.current()[1].map(x => x.m), ['local A', 'otra jugada']);
});

test('una copia idéntica a la remota sigue disponible hasta elegir una acción', async () => {
  const ui = app(new Map([['boleta_pendiente_' + A, JSON.stringify(row('misma jugada'))]]));
  await ui.load(A);
  const reading = ui.click('Reintentar');
  ui.reads[0].resolve([{data: row('misma jugada')}]);
  await reading;
  assert.equal(ui.data.has('boleta_pendiente_' + A), true);
  assert.equal(ui.saves.length, 0);
  ui.click('Descartar copia local y recuperar en línea');
  assert.deepEqual(ui.current(), row('misma jugada'));
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
  assert.equal(ui.saves.length, 0);
});

test('el reintento de un guardado fallido en la misma sesión sigue disponible tras una lectura válida', async () => {
  const ui = app();
  const reading = ui.load(A);
  ui.reads[0].resolve([]);
  await reading;
  ui.toggle('nueva', A);
  ui.saves[0].reject(new Error('sin red'));
  await new Promise(setImmediate);
  const retry = ui.click('Reintentar');
  assert.equal(ui.reads.length, 1);
  assert.deepEqual(ui.saves[1].body.data, row('nueva'));
  ui.saves[1].resolve(ok);
  await retry;
  assert.equal(ui.data.has('boleta_pendiente_' + A), false);
});

test('los scripts completos del HTML compilan', () => {
  for (const [, source] of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)){
    new vm.Script(source);
  }
});
