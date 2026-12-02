'use strict';

const W = 1600;
const H = 520;
const C = {
    bg: '#0b1018', shell: '#121d2b', item: '#162438', faint: '#263b51',
    text: '#f2f7fb', muted: '#a6bdd3', accent: '#83def9', selected: '#184158',
    warning: '#efa989', live: '#82e4bd',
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
    c.text('FOR BMW ID7', 33, 96, 18, C.accent);
    const tabs = [['proxies', 'Proxies'], ['import', 'Import'], ['logs', 'Live logs']];
    tabs.forEach(([tab, label], index) =>
        button(c, 'tab-' + tab, label, 30, 139 + index * 67, 230, 52,
            () => cmd.tab(tab), tab === state.tab));
    button(c, 'close', 'Close', 30, 428, 230, 50, cmd.close, false);
}

function proxies(c, state, cmd) {
    const step = 6;
    const start = Math.min(state.offset, Math.floor(Math.max(0, state.nodes.length - 1) / step) * step);
    c.text('Proxies', 330, 65, 37, C.text);
    c.text('Active route  ' + (state.current || '—').slice(0, 52), 332, 107, 23, C.muted,
        { literal: true });
    if (!state.nodes.length) c.text(state.ready ? 'Import a proxy profile to get started' : 'Waiting for Clash service', 332, 182, 25, C.muted);
    state.nodes.slice(start, start + step).forEach((name, index) => {
        const x = 330 + (index % 2) * 593;
        const y = 141 + Math.floor(index / 2) * 79;
        button(c, 'node-' + (start + index), name.slice(0, 46), x, y, 570, 64,
            () => cmd.select(name), name === state.current);
    });
    if (start > 0) button(c, 'previous', 'Previous', 330, 398, 148, 42, () => cmd.page(-step), false);
    if (start + step < state.nodes.length) button(c, 'next', 'Next', 492, 398, 118, 42, () => cmd.page(step), false);
}

function importPage(c, state, cmd) {
    c.text('Import proxy', 330, 65, 37, C.text);
    c.text('Enter a subscription URL or an HTTP / SOCKS5 endpoint', 332, 105, 21, C.muted);
    c.roundRect(330, 126, 1205, 57, 9, C.item);
    const shown = state.input ? '•'.repeat(Math.min(50, state.input.length)) + '  ' + state.input.length : 'https://…';
    c.text(shown, 348, 162, 23, C.text, { literal: true });
    const rows = state.symbols ? ['1234567890', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', ':/.?&=%#@-_+~[]!$*(),;'] :
        ['1234567890', 'abcdefghijklmnopqrstuvwxyz', ':/.?&=%#@-_+~[]!$*(),;'];
    for (const [row, chars] of rows.entries()) {
        Array.from(chars).forEach((char, column) => {
            button(c, 'key-' + row + '-' + column, char, 330 + 46 * column, 199 + row * 49, 41, 40,
                () => cmd.key(char), false);
        });
    }
    button(c, 'shift', state.symbols ? 'Lowercase' : 'Uppercase', 330, 355, 166, 47, cmd.layout, false);
    button(c, 'backspace', 'Backspace', 508, 355, 164, 47, () => cmd.key('Backspace'), false);
    button(c, 'clear', 'Clear', 684, 355, 100, 47, cmd.clear, false);
    button(c, 'save', state.busy ? 'Importing…' : 'Import', 1311, 355, 224, 47, cmd.import, true);
}

function logs(c, state) {
    c.text('Live logs', 330, 65, 37, C.text);
    if (!state.logs.length) c.text('New proxy connections appear here', 332, 155, 25, C.muted);
    state.logs.slice(-8).reverse().forEach((line, index) => {
        const y = 105 + index * 43;
        if (index % 2 === 0) c.fillRect(329, y, 1207, 40, C.shell);
        c.text(line.slice(0, 126), 344, y + 27, 20, C.text, { literal: true });
    });
}

function view(c, state, cmd) {
    c.fillRect(0, 0, W, H + Math.max(0, c.extra || 0), C.bg);
    sidebar(c, state, cmd);
    if (state.tab === 'proxies') proxies(c, state, cmd);
    else if (state.tab === 'import') importPage(c, state, cmd);
    else logs(c, state);
    c.fillRect(330, 452, 1207, 1, C.faint);
    c.text(state.ready ? '●  Mihomo connected' : '●  Service unavailable', 332, 489, 21,
        state.ready ? C.live : C.warning);
    if (state.message) c.text(state.message.slice(0, 82), 658, 489, 21, C.muted, { literal: true });
}

module.exports = { view };
