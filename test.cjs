const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const rows = require('./products.json');
let app, reply, calls = [], timers = new Map(), saved;
const context = {
    document: { addEventListener: (_, fn) => fn() }, navigator: {},
    Alpine: { data: (_, factory) => app = factory() },
    FormData, AbortController, console: {log(){},warn(){}},
    localStorage: {setItem: (_, value) => saved = value},
    setTimeout: (fn, delay) => timers.set(delay, fn) && delay,
    clearTimeout: delay => timers.delete(delay),
    fetch: async (url, opts) => {
        if (opts.body) calls.push([...opts.body.values()]);
        return reply(opts);
    }
};
vm.runInNewContext(fs.readFileSync('products-fallback.js','utf8'), context);
vm.runInNewContext(fs.readFileSync('app.js','utf8'), context);
const respond = data => () => ({ok:true, json:async () => data});
(async () => {
    reply = () => ({ok:false,status:404});
    await app.refreshCatalog();
    assert.equal(app.bakeryProducts.length,515);
    assert.match(app.catalogMessage,/404/);
    reply = respond(rows);
    await app.refreshCatalog();
    assert.equal(app.bakeryProducts.length, 515);
    assert.deepEqual(JSON.parse(saved), rows);
    app.bakerySearchQuery = 'sernik na zimno luz';
    assert(app.filteredBakeryProducts.some(p => p.ean === '2918727000000'));
    for (const bad of [[], [...rows, rows[0]], [{}]]) {
        reply = respond(bad);
        await app.refreshCatalog();
        assert(app.catalogMessage);
        assert.equal(app.bakeryProducts, rows);
    }
    reply = respond({success:true});
    for (const code of ['11111111','TAG1','22222222']) app.handleScan(code);
    app.resetPairing();
    assert.deepEqual(calls, [['11111111','true','TAG1']]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(app.pairingStatus.type,'status-success');
    app.handleScan('TAG2');
    assert.equal(calls.length,1);
    timers.get(2000)();
    assert(!app.isProcessing && !app.scannedEtiquette && !app.scannedProduct);
    for (reply of [respond({success:false}),respond({}),respond({success:'false'}),
        respond({success:true,error:'failed'}), () => ({ok:false,status:500}),
        () => ({ok:true,json(){throw Error()}}), () => {throw Error()}]) {
        await app.pair('11111111','TAG1');
        assert.equal(app.pairingStatus.type,'status-error');
        assert(app.isProcessing);
        timers.get(2000)();
        assert(!app.isProcessing);
    }
    reply = opts => new Promise((_,reject) => opts.signal.addEventListener('abort',()=>reject(Error())));
    const pending = app.pair('11111111','TAG1');
    timers.get(5000)();
    await pending;
    assert.equal(app.pairingStatus.type,'status-error');
    timers.get(2000)();
    reply = respond({success:true});
    app.scanMode = 'bakery';
    app.scannedEtiquette = 'TAG2';
    app.selectedBakeryProduct = rows[0].ean;
    calls = [];
    await Promise.all([app.pairBakeryProduct(),app.pairBakeryProduct()]);
    assert.equal(calls.length,1);
    timers.get(2000)();
    assert(!app.selectedBakeryProduct && !app.scannedEtiquette);
    reply = respond({success:false});
    app.handleScan('TAG3');
    app.selectedBakeryProduct = rows[0].ean;
    app.bakerySearchQuery = rows[0].name;
    await app.pairBakeryProduct();
    assert.equal(app.pairingStatus.type, 'status-error');
    app.handleScan('TAG4');
    assert.equal(app.scannedEtiquette,'TAG3');
    timers.get(2000)();
    assert(!app.isProcessing && !app.scannedEtiquette && !app.selectedBakeryProduct && !app.bakerySearchQuery);
    app.handleScan('TAG4');
    assert.equal(app.scannedEtiquette,'TAG4');
    assert.equal(calls.length,2);
    console.log('OK');
})();
