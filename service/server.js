'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const yaml = require('js-yaml');
const WebSocket = require('ws');
const { importedNodes, MAX_PROFILE } = require('./profiles');

const root = path.resolve(process.env.CLASH_ID7_CORE_DIR || path.join(__dirname, '..'));
const state = path.join(root, 'state');
const profile = path.join(state, 'config.yaml');
const uplink = path.join(state, 'uplink.yaml');
const registry = '/var/opt/public/oap/oap_12201/data/apps/clash_bmw_id7.json';
const group = 'MGU-Outbound';
const servicePort = Number(process.env.CLASH_ID7_SERVICE_PORT || 17895);
const accessFile = path.join(state, 'native-service.json');
const portFile = path.join(state, 'native-proxy-port');
const logs = [];
const samples = [];
const streams = new Set();
let traffic = { up: 0, down: 0, upTotal: 0, downTotal: 0 };
let draining = false;
let changing = false;
let speedTest = null;
const speedQuery = '?timeout=4000&expected=204&url=' +
    encodeURIComponent('http://cp.cloudflare.com/generate_204');

function privateWrite(file, data, owner) {
    const temporary = file + '.' + crypto.randomBytes(8).toString('hex');
    try {
        const fd = fs.openSync(temporary, 'wx', 0o600);
        try {
            if (owner) fs.fchownSync(fd, owner.uid, owner.gid);
            fs.writeFileSync(fd, data);
        } finally { fs.closeSync(fd); }
        fs.renameSync(temporary, file);
    } finally {
        try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
}

const pairToken = crypto.randomBytes(32).toString('hex');
const tokenData = JSON.stringify({ token: pairToken });
privateWrite(accessFile, tokenData);

function provision() {
    if (process.platform !== 'linux' || process.getuid() !== 0 || !fs.existsSync(registry)) return;
    try {
        const uid = Number(JSON.parse(fs.readFileSync(registry, 'utf8')).userId);
        if (!Number.isInteger(uid) || uid < 12203 || uid > 12450) return;
        const directory = '/var/opt/public/oap/oap_' + uid + '/data';
        const app = fs.lstatSync(directory);
        if (!app.isDirectory()) return;
        const file = path.join(directory, 'clash-service.json');
        if (fs.existsSync(file)) {
            const existing = fs.lstatSync(file);
            if (existing.isFile() && existing.uid === uid && existing.size === tokenData.length &&
                (existing.mode & 0o777) === 0o600 && fs.readFileSync(file, 'utf8') === tokenData) return;
        }
        privateWrite(file, tokenData, { uid, gid: uid });
    } catch (_) { /* Retry while the Store is installing the app. */ }
}

function baseConfig() { return yaml.load(fs.readFileSync(profile, 'utf8')); }
function serialized(config) {
    return yaml.dump(config, { noRefs: true, lineWidth: -1 })
        .replace(/^secret: .*$/m, "secret: '" + config.secret.replace(/'/g, "''") + "'");
}
function controller(config) {
    const match = /^127\.0\.0\.1:(\d+)$/.exec(config['external-controller'] || '');
    if (!match || !config.secret || Number(match[1]) > 65535) throw new Error('Core needs a password-protected loopback controller');
    return Number(match[1]);
}

function core(method, route, body) {
    return new Promise((resolve, reject) => {
        const config = baseConfig();
        const message = body === undefined ? '' : JSON.stringify(body);
        const request = http.request({
            hostname: '127.0.0.1', port: controller(config), method, path: route,
            headers: { Authorization: 'Bearer ' + config.secret, 'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(message) },
        }, response => {
            let data = '';
            response.setEncoding('utf8');
            response.on('data', chunk => {
                data += chunk;
                if (data.length > MAX_PROFILE) request.destroy(new Error('Core reply too large'));
            });
            response.on('error', reject);
            response.on('end', () => {
                try {
                    if (response.statusCode >= 400) throw new Error('Mihomo rejected the request');
                    resolve(data ? JSON.parse(data) : null);
                } catch (error) { reject(error); }
            });
        });
        request.setTimeout(12000, () => request.destroy(new Error('Mihomo timed out')));
        request.on('error', reject);
        request.end(message);
    });
}

function stream(route, receive) {
    if (draining) return;
    const config = baseConfig();
    const auth = (route.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(config.secret);
    const ws = new WebSocket('ws://127.0.0.1:' + controller(config) + route + auth, { maxPayload: 16384 });
    streams.add(ws);
    ws.on('message', bytes => {
        try { receive(JSON.parse(bytes.toString())); }
        catch (_) { /* Ignore malformed stream data. */ }
    });
    ws.on('error', () => {});
    ws.on('close', () => {
        streams.delete(ws);
        if (!draining) setTimeout(() => stream(route, receive), 1500);
    });
}

function receiveLog(value) {
    if (typeof value.payload !== 'string') return;
    const clean = value.payload.replace(/https?:\/\/[^\s]+/g, '[URL]')
        .replace(/(token|password|secret)=[^\s&]+/gi, '$1=[hidden]');
    logs.push(clean.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 300));
    if (logs.length > 60) logs.shift();
}

function receiveTraffic(value) {
    const number = key => Number.isFinite(value[key]) && value[key] >= 0 ? value[key] : 0;
    traffic = { up: number('up'), down: number('down'), upTotal: number('upTotal'), downTotal: number('downTotal') };
    samples.push([traffic.up, traffic.down]);
    if (samples.length > 60) samples.shift();
}

async function status() {
    const [selection, running] = await Promise.all([core('GET', '/proxies/' + group), core('GET', '/configs')]);
    const mixedPort = Number(running['mixed-port']) || 0;
    return { current: selection.now, nodes: selection.all || [], enabled: mixedPort > 0,
        mixedPort, traffic, samples: samples.slice(), logs: logs.slice(), speedTest };
}

async function startSpeedTest() {
    if (speedTest && speedTest.done < speedTest.total) return speedTest;
    const config = baseConfig();
    if (!config['mixed-port']) throw new Error('Turn the proxy on before testing');
    const names = (config.proxies || []).map(node => node.name);
    if (!names.length) throw new Error('Import proxy nodes before testing');
    const test = { total: names.length, done: 0, results: Object.create(null) };
    speedTest = test;
    let index = 0;
    async function worker() {
        while (speedTest === test && index < names.length) {
            const name = names[index++];
            let delay = null;
            try {
                const reply = await core('GET', '/proxies/' + encodeURIComponent(name) + '/delay' + speedQuery);
                if (reply && Number.isInteger(reply.delay) && reply.delay >= 0) delay = reply.delay;
            } catch (_) { /* Report an unreachable node and continue the batch. */ }
            test.results[name] = delay;
            test.done++;
        }
    }
    for (let workerIndex = 0; workerIndex < Math.min(6, names.length); workerIndex++) worker();
    return test;
}

async function change(operation) {
    if (changing) throw new Error('Another operation is in progress');
    changing = true;
    try { return await operation(); }
    finally { changing = false; }
}

async function setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw new Error('Expected an On or Off setting');
    const running = await core('GET', '/configs');
    const previous = Number(running['mixed-port']) || 0;
    let wanted = previous || 17890;
    if (fs.existsSync(portFile)) {
        const remembered = Number(fs.readFileSync(portFile, 'utf8'));
        if (!previous && Number.isInteger(remembered) && remembered >= 1 && remembered <= 65535) wanted = remembered;
    }
    if (previous) privateWrite(portFile, String(previous));
    const next = enabled ? wanted : 0;
    if (next === previous) return status();

    const files = (fs.existsSync(uplink) ? [profile, uplink] : [profile]).map(file => ({
        file, owner: fs.statSync(file), before: fs.readFileSync(file, 'utf8'),
    }));
    const patch = port => core('PATCH', '/configs', { 'mixed-port': port });
    await patch(next);
    try {
        const updated = await core('GET', '/configs');
        if ((Number(updated['mixed-port']) || 0) !== next) throw new Error('Mihomo did not change its mixed port');
        for (const item of files) {
            const config = yaml.load(item.before);
            config['mixed-port'] = next;
            privateWrite(item.file, serialized(config), item.owner);
        }
    } catch (error) {
        for (const item of files) privateWrite(item.file, item.before, item.owner);
        await patch(previous);
        throw error;
    }
    if (!enabled) {
        speedTest = null;
        await core('DELETE', '/connections');
    }
    return status();
}

async function apply(input) {
    const candidate = path.join(state, 'native-import.' + crypto.randomBytes(8).toString('hex') + '.yaml');
    try {
        const config = baseConfig();
        const nodes = await importedNodes(input, config['mixed-port']);
        if (!Number.isInteger(config['mixed-port'])) throw new Error('The mixed proxy port is missing');
        const original = fs.readFileSync(profile);
        const activeConfig = fs.existsSync(uplink) ? yaml.load(fs.readFileSync(uplink, 'utf8')) : null;
        const selector = (config['proxy-groups'] || []).find(item => item.name === group && item.type === 'select');
        if (!selector) throw new Error('Missing MGU-Outbound selector');
        config.proxies = nodes;
        selector.proxies = ['DIRECT', 'REJECT'].concat(nodes.map(node => node.name));
        const owner = fs.statSync(profile);
        const runtimeOwner = activeConfig ? fs.statSync(uplink) : owner;
        const persisted = serialized(config);
        const runtime = serialized(!config.dns && activeConfig && activeConfig.dns ?
            Object.assign({}, config, { dns: activeConfig.dns }) : config);
        privateWrite(candidate, runtime, runtimeOwner);
        const checked = spawnSync(path.join(root, process.platform === 'win32' ? 'mihomo.exe' : 'mihomo'),
            ['-d', state, '-f', candidate, '-t'], { stdio: 'ignore', timeout: 12000 });
        if (checked.error || checked.status !== 0) throw new Error('Mihomo could not validate the imported profile');
        await core('PUT', '/configs?force=true', { path: candidate });
        try {
            privateWrite(profile, persisted, owner);
            if (activeConfig) privateWrite(uplink, runtime, runtimeOwner);
        } catch (_) {
            privateWrite(profile, original, owner);
            await core('PUT', '/configs?force=true', { path: activeConfig ? uplink : profile });
            throw new Error('The imported profile could not be saved');
        }
        speedTest = null;
        return { imported: nodes.length };
    } finally {
        try { fs.unlinkSync(candidate); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
}

function body(request) {
    return new Promise((resolve, reject) => {
        const parts = [];
        let size = 0;
        request.on('data', bytes => {
            size += bytes.length;
            if (size > MAX_PROFILE + 32768) request.destroy(new Error('Request too large'));
            else parts.push(bytes);
        });
        request.on('error', reject);
        request.on('end', () => {
            try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); }
            catch (_) { reject(new Error('Invalid request')); }
        });
    });
}

function authorized(header) {
    if (typeof header !== 'string' || header.length !== 71 || !header.startsWith('Bearer ')) return false;
    const offered = Buffer.from(header.slice(7));
    return offered.length === 64 && crypto.timingSafeEqual(offered, Buffer.from(pairToken));
}

const server = http.createServer(async (request, response) => {
    const reply = (code, value) => {
        response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify(value));
    };
    if (!authorized(request.headers.authorization)) return reply(401, { error: 'Pairing required' });
    try {
        if (request.method === 'GET' && request.url === '/status') return reply(200, await status());
        if (request.method === 'POST' && request.url === '/speed-test') {
            return reply(200, await change(startSpeedTest));
        }
        if (request.method === 'POST' && request.url === '/import') {
            const input = (await body(request)).input;
            return reply(200, await change(() => apply(input)));
        }
        if (request.method === 'POST' && request.url === '/enabled') {
            const enabled = (await body(request)).enabled;
            return reply(200, await change(() => setEnabled(enabled)));
        }
        if (request.method === 'POST' && request.url === '/select') {
            const name = (await body(request)).name;
            return reply(200, await change(async () => {
                const selection = await core('GET', '/proxies/' + group);
                if (typeof name !== 'string' || !selection.all.includes(name)) throw new Error('Unknown proxy');
                await core('PUT', '/proxies/' + group, { name });
                return status();
            }));
        }
        reply(404, { error: 'Unknown action' });
    } catch (error) {
        reply(400, { error: error.message.replace(/https?:\/\/[^\s]+/g, '[URL]').slice(0, 160) });
    }
});
server.listen(servicePort, '127.0.0.1', () => {
    provision();
    const timer = setInterval(provision, 2500);
    timer.unref();
    stream('/logs?level=info', receiveLog);
    stream('/traffic', receiveTraffic);
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    draining = true;
    for (const ws of streams) ws.terminate();
    server.close(() => process.exit(0));
});
