'use strict';

const W = 1600;
const H = 520;
const C = {
    bg: '#0b1018', shell: '#121d2b', item: '#162438', faint: '#263b51',
    text: '#f2f7fb', muted: '#a6bdd3', accent: '#83def9', selected: '#184158',
    warning: '#efa989', live: '#82e4bd', download: '#7ea5fd',
};

function button(c, id, label, x, y, width, height, press, active) {
    c.roundRect(x, y, width, height, 9, active ? C.selected : C.item);
    c.text(label, x + 16, y + Math.floor(height * 0.67), height < 43 ? 19 : 23,
        active ? C.accent : C.text, { literal: true });
    c.target(x, y, width, height, press, id);
}

function sidebar(c, state, cmd) {
    c.fillRect(0, 0, 290, H, C.shell);
    c.text('Clash', 30, 63, 40, C.text);
    c.text('BMW ID7', 33, 96, 18, C.accent);
    const tabs = [['overview', '总览'], ['proxies', '代理节点'], ['import', '导入配置'], ['logs', '实时日志']];
    tabs.forEach(([tab, label], index) =>
        button(c, 'tab-' + tab, label, 30, 139 + index * 67, 230, 52,
            () => cmd.tab(tab), tab === state.tab));
    button(c, 'close', '关闭', 30, 428, 230, 50, cmd.close, false);
}

function nodeLabel(name) {
    if (name === 'DIRECT') return '直连';
    if (name === 'REJECT') return '拒绝';
    return name || '未选择';
}

function fitLabel(c, text, width) {
    if (c.textWidth(text, 23, { literal: true }) <= width) return text;
    const chars = Array.from(text);
    while (chars.length && c.textWidth(chars.join('') + '…', 23, { literal: true }) > width) chars.pop();
    return chars.join('') + '…';
}

function size(bytes, rate) {
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let value = bytes || 0;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
    return (unit ? value.toFixed(value >= 10 ? 1 : 2) : Math.round(value)) + ' ' + units[unit] + (rate ? '/s' : '');
}

function overview(c, state) {
    const data = state.traffic;
    c.text('总览', 330, 65, 37, C.text);
    c.text(state.ready && state.enabled ? '本机代理  127.0.0.1:' + state.mixedPort +
        '  |  ' + nodeLabel(state.current).slice(0, 46) : state.ready ? '本机代理已关闭' : '正在连接服务',
    332, 103, 22, C.muted, { literal: true });
    const cards = [
        ['上传速率', size(data.up, true), C.live],
        ['下载速率', size(data.down, true), C.download],
        ['累计上传', size(data.upTotal, false), C.text],
        ['累计下载', size(data.downTotal, false), C.text],
    ];
    cards.forEach(([label, value, color], index) => {
        const x = 330 + index * 305;
        c.roundRect(x, 121, 289, 88, 10, C.item);
        c.text(label, x + 18, 150, 18, C.muted);
        c.text(value, x + 18, 188, 29, color, { literal: true });
    });
    c.roundRect(330, 227, 1204, 218, 12, C.shell);
    c.text('最近 60 秒流量', 350, 259, 23, C.text);
    c.roundRect(1183, 246, 9, 9, 4, C.live);
    c.text('上传', 1200, 257, 17, C.muted);
    c.roundRect(1330, 246, 9, 9, 4, C.download);
    c.text('下载', 1347, 257, 17, C.muted);
    const x = 458, right = 1510, top = 285, bottom = 416;
    const peak = state.samples.reduce((max, sample) => Math.max(max, sample[0], sample[1]), 1024);
    const scale = Math.pow(2, Math.ceil(Math.log2(peak)));
    [top, (top + bottom) / 2, bottom].forEach(y => c.line(x, y, right, y, 1, C.faint));
    c.text(size(scale, true), 349, top + 6, 15, C.muted, { literal: true });
    c.text(size(scale / 2, true), 349, (top + bottom) / 2 + 5, 15, C.muted, { literal: true });
    c.text('0 B/s', 349, bottom + 5, 15, C.muted, { literal: true });
    if (state.samples.length > 1) {
        [C.live, C.download].forEach((color, index) => {
            const points = state.samples.map((sample, time) => [
                x + (right - x) * (60 - state.samples.length + time) / 59,
                bottom - (bottom - top) * sample[index] / scale,
            ]);
            c.polyline(points, 2.5, color);
        });
    }
}

function proxies(c, state, cmd) {
    const step = 6;
    const start = Math.min(state.offset, Math.floor(Math.max(0, state.nodes.length - 1) / step) * step);
    const speed = state.speedTest;
    const testing = speed && speed.done < speed.total;
    c.text('代理节点', 330, 65, 37, C.text);
    c.text('当前出口  ' + nodeLabel(state.current).slice(0, 52), 332, 107, 23, C.muted,
        { literal: true });
    if (!state.nodes.length) c.text(state.ready ? '请先导入代理配置' : '正在连接 Clash 服务', 332, 182, 25, C.muted);
    state.nodes.slice(start, start + step).forEach((name, index) => {
        const x = 330 + (index % 2) * 593;
        const y = 141 + Math.floor(index / 2) * 79;
        const result = speed && speed.results[name];
        const tested = speed && Object.prototype.hasOwnProperty.call(speed.results, name);
        button(c, 'node-' + (start + index), fitLabel(c, nodeLabel(name), tested ? 416 : 538), x, y, 570, 64,
            () => cmd.select(name), name === state.current);
        if (tested) c.text(result === null ? '不可达' : result + ' ms', x + 550, y + 42, 21,
            result === null ? C.warning : C.live, { align: 'right', literal: true });
    });
    if (start > 0) button(c, 'previous', '上一页', 330, 398, 148, 42, () => cmd.page(-step), false);
    if (start + step < state.nodes.length) button(c, 'next', '下一页', 492, 398, 118, 42, () => cmd.page(step), false);
    const caption = testing ? `测速中 ${speed.done}/${speed.total}` : '一键测速';
    button(c, 'speed-test', caption, 1322, 398, 212, 42, cmd.speedTest, state.ready && !testing);
    if (speed && !testing) c.text(`已测 ${speed.total} 个节点`, 1298, 426, 20, C.muted, { align: 'right' });
}

function importPage(c, state, cmd) {
    c.text('导入代理', 330, 65, 37, C.text);
    c.text('输入订阅链接或 HTTP / SOCKS5 代理地址', 332, 105, 21, C.muted);
    c.roundRect(330, 126, 1205, 57, 9, C.item);
    const shown = state.input ? '*'.repeat(Math.min(50, state.input.length)) + '  ' + state.input.length : 'https://…';
    c.text(shown, 348, 162, 23, C.text, { literal: true });
    const rows = state.symbols ? ['1234567890', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ':/.?&=%#@-_+~[]!$*(),;'] :
        ['1234567890', 'abcdefghijklmnopqrstuvwxyz', ':/.?&=%#@-_+~[]!$*(),;'];
    for (const [row, chars] of rows.entries()) {
        Array.from(chars).forEach((char, column) => {
            button(c, 'key-' + row + '-' + column, char, 330 + 46 * column, 199 + row * 49, 41, 40,
                () => cmd.key(char), false);
        });
    }
    button(c, 'shift', state.symbols ? '切换小写' : '切换大写', 330, 355, 166, 47, cmd.layout, false);
    button(c, 'backspace', '退格', 508, 355, 164, 47, () => cmd.key('Backspace'), false);
    button(c, 'clear', '清空', 684, 355, 100, 47, cmd.clear, false);
    button(c, 'save', state.busy ? '正在导入' : '导入', 1311, 355, 224, 47, cmd.import, true);
}

function logs(c, state) {
    c.text('实时日志', 330, 65, 37, C.text);
    if (!state.logs.length) c.text('新的代理连接将显示在这里', 332, 155, 25, C.muted);
    state.logs.slice(-8).reverse().forEach((line, index) => {
        const y = 105 + index * 43;
        if (index % 2 === 0) c.fillRect(329, y, 1207, 40, C.shell);
        c.text(line.slice(0, 126), 344, y + 27, 20, C.text, { literal: true });
    });
}

function view(c, state, cmd) {
    c.fillRect(0, 0, W, H + Math.max(0, c.extra || 0), C.bg);
    sidebar(c, state, cmd);
    if (state.tab === 'overview') overview(c, state);
    else if (state.tab === 'proxies') proxies(c, state, cmd);
    else if (state.tab === 'import') importPage(c, state, cmd);
    else logs(c, state);
    button(c, 'proxy-power', state.enabled ? '代理已开启' : '代理已关闭', 1328, 26, 206, 52,
        cmd.toggle, state.ready && state.enabled);
    c.fillRect(330, 452, 1207, 1, C.faint);
    c.roundRect(332, 475, 10, 10, 5, state.ready ? C.live : C.warning);
    c.text(state.ready ? 'Mihomo 已连接' : '服务不可用', 353, 489, 21,
        state.ready ? C.live : C.warning);
    if (state.message) c.text(state.message.slice(0, 82), 658, 489, 21, C.muted, { literal: true });
}

module.exports = { view };
