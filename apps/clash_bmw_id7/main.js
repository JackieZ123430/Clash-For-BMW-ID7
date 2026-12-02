'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const mgu = require('./kit/mgu');
const { view } = require('./view');
const installLayout = require('./layout');

function call(directory, method, route, payload) {
    return new Promise((resolve, reject) => {
        let access;
        try {
            access = JSON.parse(fs.readFileSync(path.join(directory, 'clash-service.json'), 'utf8'));
            if (!/^[0-9a-f]{64}$/.test(access.token)) throw new Error('Invalid access token');
        } catch (_) {
            return reject(new Error('Clash service is not paired'));
        }
        const body = payload === undefined ? '' : JSON.stringify(payload);
        const request = http.request({
            hostname: '127.0.0.1', port: 17895, path: route, method,
            headers: { Authorization: 'Bearer ' + access.token, 'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(body) },
        }, response => {
            let data = '';
            response.setEncoding('utf8');
            response.on('data', chunk => {
                data += chunk;
                if (data.length > 262144) request.destroy(new Error('Response too large'));
            });
            response.on('error', reject);
            response.on('end', () => {
                try {
                    const value = JSON.parse(data);
                    if (response.statusCode !== 200) throw new Error(value.error || 'Request failed');
                    resolve(value);
                } catch (error) { reject(error); }
            });
        });
        request.setTimeout(45000, () => request.destroy(new Error('Clash service timed out')));
        request.on('error', reject);
        request.end(body);
    });
}

mgu.run({
    start(ctx) {
        installLayout(ctx.display);
        const state = { tab: 'overview', current: '', nodes: [], logs: [], samples: [], offset: 0,
            enabled: false, mixedPort: 0, traffic: { up: 0, down: 0, upTotal: 0, downTotal: 0 },
            input: '', message: '', ready: false, busy: false };
        const refresh = async () => {
            if (!ctx.ui.isVisible('MAIN') || state.busy) return;
            try {
                const result = await call(ctx.dataDir, 'GET', '/status');
                Object.assign(state, result, { ready: true });
            } catch (_) { state.ready = false; }
        };
        const action = async (route, value, message) => {
            if (state.busy) return;
            state.busy = true;
            state.message = 'Working…';
            try {
                const result = await call(ctx.dataDir, 'POST', route, value);
                if (route === '/import') {
                    state.input = '';
                    state.tab = 'proxies';
                    state.offset = 0;
                }
                if (route === '/select') state.current = result.current;
                if (route === '/enabled') Object.assign(state, result);
                state.message = message;
            } catch (error) {
                state.message = error.message;
            } finally {
                state.busy = false;
                refresh();
            }
        };
        const commands = {
            tab(tab) { state.tab = tab; state.offset = 0; state.message = ''; },
            toggle() {
                if (state.ready) action('/enabled', { enabled: !state.enabled },
                    state.enabled ? 'Proxy turned off' : 'Proxy turned on');
            },
            select(name) { action('/select', { name }, 'Active route updated'); },
            key(char) {
                if (char === 'Backspace') state.input = state.input.slice(0, -1);
                else if (state.input.length < 2048) state.input += char;
            },
            clear() { state.input = ''; },
            layout() { state.symbols = !state.symbols; },
            import() { action('/import', { input: state.input }, 'Proxy profile imported'); },
            page(by) { state.offset = Math.max(0, state.offset + by); },
            close() { ctx.ui.close('MAIN'); },
        };
        ctx.ui.onVisible(refresh);
        const timer = setInterval(refresh, 1750);
        timer.unref();
        ctx.loop('MAIN', 12, () => {
            const canvas = ctx.canvas(1600, 520);
            view(canvas, state, commands);
            canvas.scroll = false;
            return ctx.ui.image('MAIN_GFX', canvas);
        });
    },
});
