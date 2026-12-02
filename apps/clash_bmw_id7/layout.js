'use strict';

// Full-width display integration adapted from pllanaio/mgu-browser (MIT).
const { Recorder } = require('./kit/record');

module.exports = function install(display) {
    if (!display) return;
    const place = display._place.bind(display);
    const drawChrome = display._drawChrome.bind(display);
    const claimTabs = display._claimTabs.bind(display);
    const native = () => display.place && display.place.full && display.gpu &&
        display.gpu.native && display.gpu.touch;

    display._place = function () {
        place();
        if (!native()) return;
        const p = this.place;
        p.scale = p.w / 1600;
        p.ox = 0;
        p.oy = p.oyTop = p.oyMid = 80;
        p.extra = Math.floor((p.h - p.oy) / p.scale - 520);
        this.gpu.place(p);
        this.recorders.clear();
        this.lastWords = null;
        this._layoutChanged();
    };

    display._drawChrome = function (root) {
        if (!native()) return drawChrome(root);
        const p = this.place;
        const chrome = this.chromeRec || (this.chromeRec = new Recorder(p.w, p.h));
        chrome.reset();
        chrome.tabRects = [];
        chrome.clip(0, 0, p.w, p.oy).clear(0).noclip();
        const target = (this.pageTargets || []).find(t => 'tgt:' + t.key === this.focusKey);
        if (target) {
            chrome.strokeRoundRect(target.x * p.scale + p.ox + 2, target.y * p.scale + p.oy + 2,
                target.w * p.scale - 4, target.h * p.scale - 4, 9, 2.5, '#83def9');
        }
        root.xf(1, 0, 0).append(chrome).xf();
        this.headEnd = 0;
    };

    display._claimTabs = function (rects, root) {
        if (!native()) return claimTabs(rects, root);
        this.tabs = [];
        const p = this.place;
        this.gpu.claim([{ x: 0, y: 0, w: p.w / p.scale, h: (p.h - p.oy) / p.scale }]);
    };
    display._tabList = () => ({ tabs: [], sel: -1, settings: -1, badges: [] });
    display._place();
};
