'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const mgu = require('./kit/mgu');
const { view } = require('./view');
const installLayout = require('./layout');

const messages = {
    'Pairing required': '请先配对代理服务',
    'Another operation is in progress': '正在处理，请稍候',
    'Unknown proxy': '找不到此节点',
    'Enter a proxy endpoint or a valid profile': '请输入代理地址或有效配置',
    'An individual endpoint needs an explicit port and no path': '单节点地址须填写端口，请去掉路径',
    'The profile is not valid YAML': '配置不是有效的 YAML',
    'Expected a Clash YAML proxies list with 1–192 entries': '配置需要包含 1 至 192 个代理节点',
    'Every proxy needs a unique name, type, server and valid port': '请检查节点名称、类型、服务器和端口',
    'Turn the proxy on before downloading a subscription': '请先开启代理再下载订阅',
    'Use a valid HTTPS subscription URL': '请输入有效的 HTTPS 订阅链接',
    'Subscription transport unavailable': '订阅服务不可用',
    'Subscription download failed': '下载订阅失败，请检查链接和网络',
    'Mihomo could not validate the imported profile': '配置校验失败，请检查节点设置',
    'The imported profile could not be saved': '保存代理配置失败',
    'Mihomo rejected the request': 'Mihomo 拒绝了请求',
    'Mihomo did not change its mixed port': 'Mihomo 未更新代理端口',
    'Mihomo timed out': 'Mihomo 响应超时',
    'Turn the proxy on before testing': '请先开启代理再测速',
    'Import proxy nodes before testing': '请先导入节点再测速',
    'Unknown action': '请更新运行时后再测速',
};

function describeError(error) {
    return messages[error.message] || ({
        ECONNREFUSED: '代理服务未启动',
        ECONNRESET: '代理服务连接中断',
        ETIMEDOUT: '连接代理服务超时',
        ERR_INVALID_URL: '代理地址格式有误',
    })[error.code] || (/[\u4e00-\u9fff]/.test(error.message) ? error.message : '操作失败，请检查代理服务和配置');
}

function call(directory, method, route, payload) {
    return new Promise((resolve, reject) => {
        let access;
        try {
            access = JSON.parse(fs.readFileSync(path.join(directory, 'clash-service.json'), 'utf8'));
            if (!/^[0-9a-f]{64}$/.test(access.token)) throw new Error('配对信息无效');
        } catch (_) {
            return reject(new Error('请先配对 Clash 服务'));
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
                if (data.length > 262144) request.destroy(new Error('服务返回的数据过多'));
            });
            response.on('error', reject);
            response.on('end', () => {
                try {
                    const value = JSON.parse(data);
                    if (response.statusCode !== 200) throw new Error(value.error || '请求失败');
                    resolve(value);
                } catch (error) { reject(error); }
            });
        });
        request.setTimeout(45000, () => request.destroy(new Error('Clash 服务响应超时')));
        request.on('error', reject);
        request.end(body);
    });
}

mgu.run({
    start(ctx) {
        installLayout(ctx.display);
        const state = { tab: 'overview', current: '', nodes: [], logs: [], samples: [], offset: 0,
            enabled: false, mixedPort: 0, traffic: { up: 0, down: 0, upTotal: 0, downTotal: 0 },
            input: '', message: '', ready: false, busy: false, speedTest: null };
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
            state.message = '正在处理';
            try {
                const result = await call(ctx.dataDir, 'POST', route, value);
                if (route === '/import') {
                    state.input = '';
                    state.tab = 'proxies';
                    state.offset = 0;
                }
                if (route === '/select') state.current = result.current;
                if (route === '/enabled') Object.assign(state, result);
                if (route === '/speed-test') state.speedTest = result;
                state.message = message;
            } catch (error) {
                state.message = describeError(error);
            } finally {
                state.busy = false;
                refresh();
            }
        };
        const commands = {
            tab(tab) { state.tab = tab; state.offset = 0; state.message = ''; },
            toggle() {
                if (state.ready) action('/enabled', { enabled: !state.enabled },
                    state.enabled ? '代理已关闭' : '代理已开启');
            },
            select(name) { action('/select', { name }, '已切换代理节点'); },
            speedTest() {
                if (state.ready && (!state.speedTest || state.speedTest.done === state.speedTest.total)) {
                    action('/speed-test', {}, '已开始测速');
                }
            },
            key(char) {
                if (char === 'Backspace') state.input = state.input.slice(0, -1);
                else if (state.input.length < 2048) state.input += char;
            },
            clear() { state.input = ''; },
            layout() { state.symbols = !state.symbols; },
            import() { action('/import', { input: state.input }, '代理配置已导入'); },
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
