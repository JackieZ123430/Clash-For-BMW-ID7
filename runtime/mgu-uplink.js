#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const uid = 3989;
const root = __dirname;
const state = path.join(root, 'state');
const bin = path.join(root, 'mihomo');
const registry = '/var/opt/mgu-uplink/uids.d';
const entry = path.join(registry, 'owner-clash-mgu-id7');
const value = uid + '\n';
const leasePath = '/run/mgu-uplink/lease.json';
const configured = path.join(state, 'config.yaml');
const effective = path.join(state, 'uplink.yaml');

function validateUid() {
    const named = fs.readFileSync('/etc/passwd', 'utf8').split('\n')
        .some(line => line.split(':')[2] === String(uid));
    const assigned = fs.readdirSync(registry).some(name => {
        const file = path.join(registry, name);
        return fs.statSync(file).isFile() &&
            fs.readFileSync(file, 'utf8').split(/\s+/).includes(String(uid));
    });
    const active = fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).some(pid => {
        try {
            const match = /^Uid:\s+([^\n]+)/m.exec(fs.readFileSync('/proc/' + pid + '/status', 'utf8'));
            return match && match[1].split(/\s+/).includes(String(uid));
        } catch (err) {
            if (err.code !== 'ENOENT' && err.code !== 'ESRCH') throw err;
            return false;
        }
    });
    if (named || assigned || active) throw new Error('Mihomo Uplink UID 3989 is already assigned');
}

function prepare() {
    const existing = fs.readFileSync(configured, 'utf8');
    if (/^dns\s*:/m.test(existing)) return configured;

    const lease = JSON.parse(fs.readFileSync(leasePath, 'utf8'));
    const servers = (lease.dns || []).filter(server => net.isIP(server) === 4);
    if (!servers.length) throw new Error('The active MGU Uplink has no IPv4 DNS server');
    const dns = ['dns:', '  enable: true', '  ipv6: false', '  enhanced-mode: redir-host', '  nameserver:']
        .concat(servers.map(server => "    - '" + server + "'")).join('\n');
    const pending = effective + '.' + process.pid;
    fs.writeFileSync(pending, existing.replace(/\s+$/, '') + '\n' + dns + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(pending, effective);
    return effective;
}

function main() {
    if (typeof process.getuid !== 'function' || process.getuid() !== 0) {
        throw new Error('The MGU Uplink launcher needs root to register its dedicated UID');
    }
    validateUid();
    const init = spawnSync('/bin/sh', [path.join(root, 'clash-mgu.sh'), 'check'], { stdio: 'inherit' });
    if (init.error) throw init.error;
    if (init.status !== 0) throw new Error('Mihomo configuration check failed');
    const config = prepare();
    fs.chownSync(state, uid, uid);
    fs.chownSync(config, uid, uid);
    if (fs.existsSync(path.join(state, 'cache.db'))) fs.chownSync(path.join(state, 'cache.db'), uid, uid);

    fs.writeFileSync(entry, value, { flag: 'wx', mode: 0o644 });
    const cleanup = () => {
        try {
            if (fs.readFileSync(entry, 'utf8') === value) fs.unlinkSync(entry);
        } catch (err) {
            if (err.code !== 'ENOENT') console.error('Cannot remove the Mihomo Uplink entry:', err.message);
        }
    };
    process.on('exit', cleanup);

    let child;
    const delay = setTimeout(() => {
        try {
            child = spawn(bin, ['-d', state, '-f', config], { uid, gid: uid, stdio: 'inherit' });
        } catch (err) {
            console.error(err.message);
            process.exitCode = 1;
            return;
        }
        child.on('error', err => {
            console.error(err.message);
            process.exitCode = 1;
        });
        child.on('exit', (code, signal) => {
            process.exitCode = code === null ? (signal === 'SIGTERM' || signal === 'SIGINT' ? 0 : 1) : code;
        });
    }, 6000);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
        process.on(signal, () => {
            if (child) child.kill(signal);
            else clearTimeout(delay);
        });
    }
}

try {
    main();
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
}
