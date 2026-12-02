'use strict';

const yaml = require('js-yaml');
const { URL } = require('url');
const { spawn } = require('child_process');

const MAX_PROFILE = 1024 * 1024;
const MAX_NODES = 192;

function parseNodes(input) {
    if (typeof input !== 'string' || !input.trim() || Buffer.byteLength(input) > MAX_PROFILE) {
        throw new Error('Enter a proxy endpoint or a valid profile');
    }
    const trimmed = input.trim();
    if (/^(https?|socks5):\/\/\S+$/i.test(trimmed)) {
        const url = new URL(trimmed);
        if (!url.hostname || !url.port || url.pathname !== '/' && url.pathname !== '' || url.search || url.hash) {
            throw new Error('An individual endpoint needs an explicit port and no path');
        }
        const label = url.hostname.replace(/^\[|\]$/g, '') + ':' + url.port;
        return [{
            name: label, type: url.protocol === 'socks5:' ? 'socks5' : 'http',
            server: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port),
            ...(url.protocol === 'https:' ? { tls: true } : {}),
            ...(url.username ? { username: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password) } : {}),
        }];
    }
    let profile;
    try { profile = yaml.load(trimmed); }
    catch (_) { throw new Error('The profile is not valid YAML'); }
    const nodes = profile && profile.proxies;
    if (!Array.isArray(nodes) || !nodes.length || nodes.length > MAX_NODES) {
        throw new Error('Expected a Clash YAML proxies list with 1–192 entries');
    }
    const names = new Set(['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE', 'GLOBAL', 'MGU-Outbound']);
    for (const node of nodes) {
        if (!node || typeof node !== 'object' || typeof node.name !== 'string' || !node.name.trim() ||
            node.name.length > 120 || /[\x00-\x1f\x7f]/.test(node.name) || names.has(node.name) ||
            typeof node.type !== 'string' || typeof node.server !== 'string' || !node.server.trim() ||
            !Number.isInteger(node.port) || node.port < 1 || node.port > 65535) {
            throw new Error('Every proxy needs a unique name, type, server and valid port');
        }
        names.add(node.name);
    }
    return nodes;
}

function fetchSubscription(address, localProxyPort) {
    return new Promise((resolve, reject) => {
        if (!Number.isInteger(localProxyPort) || localProxyPort < 1 || localProxyPort > 65535) {
            return reject(new Error('Turn the proxy on before downloading a subscription'));
        }
        const url = new URL(address);
        if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
            url.href.length > 4096 || /[\x00-\x20"\\]/.test(url.href)) {
            return reject(new Error('Use a valid HTTPS subscription URL'));
        }
        const args = ['-fsS', '--max-time', '25', '--max-filesize', String(MAX_PROFILE),
            '--proto', '=https', '--proxy', 'http://127.0.0.1:' + localProxyPort,
            '--noproxy', '', '--user-agent', 'clash.meta', '--config', '-'];
        const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'ignore'] });
        let size = 0;
        const parts = [];
        child.stdout.on('data', part => {
            size += part.length;
            if (size > MAX_PROFILE) child.kill();
            else parts.push(part);
        });
        child.stdin.on('error', () => {});
        child.on('error', () => reject(new Error('Subscription transport unavailable')));
        child.on('close', code => {
            if (code !== 0 || !size || size > MAX_PROFILE) reject(new Error('Subscription download failed'));
            else resolve(Buffer.concat(parts).toString('utf8'));
        });
        child.stdin.end('url = "' + url.href + '"\n');
    });
}

async function importedNodes(input, localProxyPort) {
    const trimmed = typeof input === 'string' ? input.trim() : '';
    if (/^https:\/\/[^\s]+$/i.test(trimmed)) {
        const parsed = new URL(trimmed);
        if (!parsed.port || parsed.pathname !== '/' && parsed.pathname !== '' || parsed.search || parsed.hash) {
            return parseNodes(await fetchSubscription(trimmed, localProxyPort));
        }
    }
    return parseNodes(input);
}

module.exports = { importedNodes, parseNodes, MAX_PROFILE };
