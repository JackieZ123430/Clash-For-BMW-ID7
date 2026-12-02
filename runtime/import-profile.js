'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const root = __dirname;
const file = process.argv[2];
if (!file) {
    process.stderr.write('Usage: node import-profile.js FILE (use - to read from stdin)\n');
    process.exit(2);
}
const token = JSON.parse(fs.readFileSync(path.join(root, 'state', 'native-service.json'), 'utf8')).token;
const input = fs.readFileSync(file === '-' ? 0 : file, 'utf8');
const body = JSON.stringify({ input });
const req = http.request({
    hostname: '127.0.0.1', port: 17895, path: '/import', method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body) },
}, res => {
    res.pipe(process.stdout);
    res.on('end', () => {
        process.stdout.write('\n');
        if (res.statusCode !== 200) process.exitCode = 1;
    });
});
req.setTimeout(45000, () => req.destroy(new Error('Import timed out')));
req.on('error', error => { process.stderr.write(error.message + '\n'); process.exitCode = 1; });
req.end(body);
