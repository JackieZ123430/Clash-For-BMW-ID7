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
const logs = [];
let draining = false;
let editing = false;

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

function logStream() {
    if (draining) return;
    const config = baseConfig();
    const ws = new WebSocket('ws://127.0.0.1:' + controller(config) +
        '/logs?level=info&token=' + encodeURIComponent(config.secret), { maxPayload: 16384 });
    ws.on('message', bytes => {
        try {
            const value = JSON.parse(bytes.toString());
            if (typeof value.payload !== 'string') return;
            const clean = value.payload.replace(/https?:\/\/[^\s]+/g, '[URL]')
                .replace(/(token|password|secret)=[^\s&]+/gi, '$1=[hidden]');
            logs.push(clean.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 300));
            if (logs.length > 60) logs.shift();
        } catch (_) { /* Ignore a malformed log entry. */ }
    });
    ws.on('error', () => {});
    ws.on('close', () => { if (!draining) setTimeout(logStream, 1500); });
    return ws;
}

async function status() {
    const selection = await core('GET', '/proxies/' + group);
    return { current: selection.now, nodes: selection.all || [], logs: logs.slice() };
}

async function apply(input) {
    if (editing) throw new Error('Another profile is being imported');
    editing = true;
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
        const serialized = data => yaml.dump(data, { noRefs: true, lineWidth: -1 })
            .replace(/^secret: .*$/m, "secret: '" + config.secret.replace(/'/g, "''") + "'");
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
        return { imported: nodes.length };
    } finally {
        editing = false;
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
        if (request.method === 'POST' && request.url === '/import') return reply(200, await apply((await body(request)).input));
        if (request.method === 'POST' && request.url === '/select') {
            if (editing) return reply(409, { error: 'Wait for the profile import' });
            const name = (await body(request)).name;
            if (typeof name !== 'string' || !(await status()).nodes.includes(name)) return reply(400, { error: 'Unknown proxy' });
            await core('PUT', '/proxies/' + group, { name });
            return reply(200, await status());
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
    logStream();
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    draining = true;
    server.close(() => process.exit(0));
});
