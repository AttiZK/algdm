// Login / lock screen layout (one per design; for now all designs use River's), built with St.
// All sizes scale with the monitor's logical height.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import Cairo from 'cairo';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';

import Gettext from 'gettext';

import {luxonFormat} from './luxon.js';

// Clock/date locale: the session's LC_TIME language (greeter: the system language), e.g. hu_HU.UTF-8 -> hu-HU
function intlLocale() {
    const names = GLib.get_language_names_with_category?.('LC_TIME') ?? GLib.get_language_names();
    for (const n of names) {
        if (n === 'C' || n === 'POSIX')
            continue;
        const tag = n.replace(/[.@].*$/, '').replace('_', '-');
        try {
            if (Intl.DateTimeFormat.supportedLocalesOf([tag]).length)
                return tag;
        } catch {}
    }
    return 'en-US';
}
const LOCALE = intlLocale();

// Visible texts from GNOME Shell's own translations (system language); "…" is dropped from menu labels
const gs = s => Gettext.dgettext('gnome-shell', s);
const bare = s => gs(s).replace(/…$/, '');
const OS_NAME = GLib.get_os_info('NAME') || 'Linux';
export const TEXT = {
    restart: () => bare('Restart…'),
    powerOff: () => bare('Power Off…'),
    switchUser: () => bare('Switch User…'),
    notListed: () => gs('Not listed?'),
    password: () => gs('Password'),
    username: () => gs('Username'),
    session: () => gs('Choose Session'),
    welcome: () => gs('Welcome to %s').replace('%s', OS_NAME),
};

// Sizing system: one pixel grid for the designer and the screens. Theme values are layer px; the
// layer is drawn at 1/K (K = scale / ceil(scale)), so a layer px is GRID = ceil(scale) device px and
// a designer (logical) px is `scale` device px. Lengths and positions snap to the device pixel grid
// (snap), the designer snaps to the same grid (logical px × scale), so both put an edge on the same
// device pixel and what lines up in the designer lines up on the screen. Values St only takes as
// whole layer px (icon sizes) are rounded in layer px, and the designer mirrors that too (lpx).
let GRID = 1;
export const snap = v => Math.round(v * GRID) / GRID;
// GNOME's show-password icon in the field (1080p px): size, inset from the border, gap before the text
// (preview/index.html PEEK: the same)
const PEEK = {size: 16, inset: 12, gap: 8};
const px = v => `${+snap(v).toFixed(4)}px`;
// shadow offsets/blur: not rounded (St takes fractional px), so 0.5 px steps stay visible
const spx = v => `${+v.toFixed(2)}px`;

// User avatar: size, gap to the name and border width in 1080p px (scale with the screen height),
// avatarRadius in % of half the size (100 = circle)
const AVATAR_LAYOUT = {avatarSize: 96, avatarGap: 16, avatarBorder: 0, avatarRadius: 100};
// GNOME's top bar buttons, taken out of the hidden top bar (GNOME order, left to right): accessibility (a11y),
// keyboard layout (kbd), system menu / quick settings (qs). By default they sit top right as in GNOME (style
// <id>Free false); with <id>Free: PosX = the button's <id>Align point (left edge / center / right edge),
// PosY its top (% of the screen). The buttons' content is the system's (which icons the quick settings
// show depends on the machine), so an edge anchor keeps that edge where the designer puts it.
// Scale: 1–5 × GNOME's size on a 4K screen (sysUnit), one for all four (with the DE switch) (qsScale; a11yScale/kbdScale: unused, older configs).
export const INDICATORS = [['a11y', 'a11y'], ['kbd', 'keyboard'], ['qs', 'quickSettings']];
// Optical size of GNOME's status icons (× the 16 px icon size). They share a 16 px grid but not the same
// ink: the accessibility figure and the wired-network blocks fill it, the speaker, Bluetooth rune, Wi-Fi fan,
// power ring and battery do not, and at the same size look a size smaller beside them. First match wins.
const ICON_OPTICAL = [[/^accessibility|^network-wired/, 1], [/^(audio-volume|audio-input|microphone)/, 1.25],
    [/^(network-wireless|network-cellular|bluetooth)/, 1.2], [/^(system-shutdown|battery)/, 1.15]];
export const iconOptical = name => name ? ICON_OPTICAL.find(([re]) => re.test(name))?.[1] ?? 1.1 : 1;
const INDICATOR_LAYOUT = {a11yPosX: 93.5, a11yPosY: 0.5, a11yScale: 1, kbdPosX: 95.5, kbdPosY: 0.5, kbdScale: 1,
    qsPosX: 98, qsPosY: 0.5, qsScale: 1,
    qsGap: 8,  // quick settings: gap between its icons (GNOME logical px, × Scale; 8–64)
    // button box (GNOME logical px, × Scale): padding left/right (GNOME: 10), top/bottom (added to the 26 px height), border width,
    // corner radius in % of half the height (100 = pill, GNOME)
    ...Object.fromEntries(['a11y', 'kbd', 'qs'].flatMap(k => [[`${k}PadX`, 10], [`${k}PadY`, 0], [`${k}Border`, 0], [`${k}Radius`, 100]]))};
// button background and border colors (default: transparent, as in GNOME; hover adds 17% white)
const IND_BOX_COLORS = Object.fromEntries(['a11y', 'kbd', 'qs'].flatMap(k => [[`${k}Bg`, '#ffffff'], [`${k}Line`, '#ffffff']]));
const IND_BOX_OPACITY = Object.fromEntries(['a11y', 'kbd', 'qs'].flatMap(k => [[`${k}Bg`, 0], [`${k}Line`, 100]]));
// Background dimming: vignette (radial gradient) instead of a flat layer; falloff = how far the dark edge reaches in (%)
const OVERLAY_LAYOUT = {overlayFalloff: 50};
const INDICATOR_STYLE = {a11y: true, kbd: true, qs: true, a11yFree: false, kbdFree: false, qsFree: false,
    a11yAlign: 'center', kbdAlign: 'center', qsAlign: 'center'};
// element on/off: clock, date, bottom bar (login tools), GNOME's top bar buttons (all of them)
const SHOW_STYLE = {clockOn: true, dateOn: true, barOn: true, topbarOn: true};
const AVATAR_LIMITS = {avatarSize: [24, 512], avatarGap: [0, 200], avatarBorder: [0, 40], avatarRadius: [0, 100],
    entryPadL: [0, 200], entryPadR: [0, 200], entryBorder: [0, 8], widgetBorder: [0, 8], widgetRadius: [0, 100], qsGap: [8, 64], a11yScale: [1, 5], kbdScale: [1, 5], qsScale: [1, 5], overlayFalloff: [10, 90],
    ...Object.fromEntries(['a11y', 'kbd', 'qs'].flatMap(k => [[`${k}PadX`, [0, 40]], [`${k}PadY`, [0, 20]], [`${k}Border`, [0, 8]]]))};
// avatarPos: above the name (aligned like the user row), or in the name row before / after it
const AVATAR_POS = ['above', 'before', 'after'];
// userPicker (login screen, 2+ users): 'list': the name opens a list; 'avatars': every user's picture in a row, no list
const USER_PICKERS = ['list', 'avatars'];
// datePlace: the date before / above / below / after the clock
const DATE_PLACES = ['before', 'above', 'below', 'after'];

// Layout parameters, in 1080p px (scaled with the monitor's logical height).
// Overridable via config.json "layout"; preview/index.html uses the same keys.
// Rows (clock, user + password, bottom bar) are placed by *PosX / *PosY in % of the screen.
// PosX is the row's align point (style.align: left edge / center / right edge), PosY its top.
// Rows are clamped to the screen.
const LAYOUTS = {
    'river': {
        clockPosX: 8.3, clockPosY: 13.9, clockSize: 104, dateSize: 14, clockLine: 1.25, dateLine: 1.3, clockGap: 2, dateX: 0, dateY: 50,
        userPosX: 8.3, userPosY: 53.8, boxW: 380, labelSize: 10, labelGap: 4, nameSize: 40, nameGap: 40,
        entryH: 50, entrySize: 22, placeholderSize: 12, charSpacing: 10, pwOffsetY: 0, submitSize: 11, submitSpacing: 3, entryPadL: 15, entryPadR: 36, entryRadius: 16, entryBorder: 1, msgGap: 12, msgSize: 13,
        barPosX: 8.3, barPosY: 84.3, gearSize: 20, barSize: 14, notListedGap: 16,
        overlayOpacity: 0, ...OVERLAY_LAYOUT,
        ...AVATAR_LAYOUT, ...INDICATOR_LAYOUT,
        // lock screen widget cards: border width (1080p px), border radius (% of half the card's shorter side, 100 = round)
        widgetPosX: 71.9, widgetPosY: 14.8, widgetW: 380, widgetSize: 13, widgetBorder: 0, widgetRadius: 25,
    },
};

// Non-numeric style: overlay color and font per category.
// Categories: clock, date, name, placeholder (password entry), actions (bottom bar + error message).
// Password entry: field (background), line (border), lineFocus, arrow (submit button).
// submit = 'text' (submitText) or an icon (SUBMIT_ICONS key); submitOn: false hides the button (Enter still works).
// entryAlign: typed text / placeholder in the field: left|center|right, auto = center in a centered user row, else left.
// Error message font/weight: own category 'error', defaults to the bottom bar's ('actions').
const ENTRY_ALIGNS = ['auto', 'left', 'center', 'right'];
// Per-row alignment (left|center|right): clock+date, user (name, entry, message), bottom bar;
// lock screen widgets: left|right (widgetPosX places that edge, % of the screen width).
const ALIGN_ROWS = ['clock', 'user', 'actions', 'widgets'];
const ALIGNS = ['left', 'center', 'right'];

const STYLES = {
    'river': {
        overlay: '#000000', passwordChar: '·', cursor: 'block',
        clockFormat: 'HH:mm', dateFormat: 'cccc / LLLL d', dateUpper: false, nameUpper: false,
        align: Object.freeze({clock: 'left', user: 'left', actions: 'left', widgets: 'left'}),
        submit: 'text', submitText: 'GO', submitOn: true, entryAlign: 'auto',
        fonts: {clock: 'Adwaita Sans', date: 'Adwaita Sans', name: 'Adwaita Sans', placeholder: 'Adwaita Sans', actions: 'Adwaita Sans', label: 'Adwaita Sans', arrow: 'Adwaita Sans'},
        weights: {clock: 700, date: 700, name: 700, placeholder: 700, actions: 700, label: 700, arrow: 700},
        colors: {clock: '#fffdf5', date: '#a89e8d', name: '#fffdf5', placeholder: '#a89e8d', actions: '#a89e8d', error: '#f7c594', password: '#fffdf5',
            field: '#ffffff', line: '#f7c594', lineFocus: '#f7c594', arrow: '#fffdf5', avatarBorder: '#f7c594', label: '#a89e8d', session: '#a89e8d', a11y: '#ffffff', kbd: '#ffffff', qs: '#ffffff', widgetBg: '#fafafb', widgetLine: '#ffffff', ...IND_BOX_COLORS},
        opacity: {clock: 100, date: 100, name: 100, placeholder: 35, actions: 100, error: 100, password: 100,
            field: 3, line: 5, lineFocus: 25, arrow: 80, avatarBorder: 60, label: 55, session: 100, a11y: 100, kbd: 100, qs: 100, widgetBg: 10, widgetLine: 20, ...IND_BOX_OPACITY},
        avatar: true, avatarPos: 'above', datePlace: 'below', userPicker: 'avatars', ...INDICATOR_STYLE, ...SHOW_STYLE, notListed: true, vignette: false,
        label: true, labelText: '',  // label above the name; '' = “Welcome to <OS name>” (GNOME translation)
    },
};
const LABEL_MAX = 1000;
const SUBMIT_GAP = 16;  // submit button: distance from the field's right edge (1080p px)

// Per-element text shadow: x, y, blur in theme units (1080p px), color + opacity; on: false = none.
const SHADOW_CATS = ['clock', 'date', 'name', 'password', 'placeholder', 'error', 'actions', 'label', 'avatar', 'session', 'arrow', 'cursor'];
const SHADOW_OFF = {on: false, x: 0, y: 2, blur: 6, color: '#000000', opacity: 60};
// cursor: the blinking cursor's glow (box shadow), on by default
for (const [t, sh] of Object.entries({river: {clock: {on: true, x: 0, y: 6, blur: 10, opacity: 67},
    cursor: {on: true, x: 0, y: 0, blur: 6, color: '#fffdf5', opacity: 100}}}))
    STYLES[t].shadow = Object.fromEntries(SHADOW_CATS.map(k => [k, {...SHADOW_OFF, ...(sh[k] ?? {})}]));

// Selectable password characters (same list as the preview dropdown)
// Blinking cursor at the next character: underscore, bar, block or off
const CURSORS = ['underscore', 'bar', 'block', 'none'];

const PASSWORD_CHARS = [...'✦✧★☆✱✳✶✸❋∗•·●○◉⬤◆◇♦❖■□▪▫⬣⎔⛤✝✥🌣×✕✖X#−—♥'];

// Submit button icons (24x24 strokes; color baked into the drawing)
const SUBMIT_ICONS = {
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    enter: '<path d="M20 4v7a4 4 0 0 1-4 4H4"/><path d="M9 10l-5 5 5 5"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>',
    circle: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8M12 16l4-4-4-4"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="M21 2l-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
    unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
};
const SUBMIT_KINDS = ['text', ...Object.keys(SUBMIT_ICONS)];

// Vignette gradient stops [offset 0..1 of the center→corner radius, alpha factor]: transparent up to
// 1 - falloff%, then a smoothstep to full strength at the corners. Same curve in preview/index.html.
const vignetteStops = falloff => {
    const inner = 1 - Math.min(90, Math.max(10, falloff)) / 100, n = 8;
    const out = [[0, 0]];
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        out.push([inner + (1 - inner) * t, t * t * (3 - 2 * t)]);
    }
    return out;
};

const hexRgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`;
};

// St clips text shadows to the label's own box (hard edge on the left, large blurs vanish).
// Shadowed labels get inner padding equal to the shadow extent; the parent layout does not
// see it: it is subtracted from the requested size and the allocated box is pushed out by it.
// The theme code does not see it either: x, y, width and height read the text's box (as the
// designer's element box), so a shadow never moves what is placed by them.
const SHADOW_RE = /text-shadow:\s*(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px/;
const SIDES = ['top', 'right', 'bottom', 'left'];

function shadowRoom(style) {
    const m = SHADOW_RE.exec(style ?? '');
    if (!m)
        return 0;
    const [x, y, blur] = m.slice(1).map(v => +v || 0);
    return Math.ceil(blur * 1.5 + Math.max(Math.abs(x), Math.abs(y))) + 2;
}


// inner padding per side from the style (px; simple forms only)
function paddings(style) {
    const p = [0, 0, 0, 0];
    for (const d of (style ?? '').split(';')) {
        const m = /^\s*padding(?:-(top|right|bottom|left))?\s*:\s*(.+)$/.exec(d);
        if (!m)
            continue;
        const v = m[2].trim().split(/\s+/).map(t => parseFloat(t) || 0);
        if (m[1])
            p[SIDES.indexOf(m[1])] = v[0];
        else
            [p[0], p[1], p[2], p[3]] = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
    }
    return p;
}

const RoomLabel = GObject.registerClass(class AlgdmLabel extends St.Label {
    _init(params = {}) {
        const {style, ...rest} = params;
        super._init(rest);
        this._room = 0;
        this.set_style(style ?? null);
    }

    set_style(style) {
        this._room = shadowRoom(style);
        if (this._room) {
            const p = paddings(style);
            style = style.replace(/;?\s*$/, ';') + SIDES.map((side, i) => ` padding-${side}: ${p[i] + this._room}px;`).join('');
        }
        super.set_style(style);
        this.queue_relayout();
    }

    vfunc_get_preferred_width(forHeight) {
        const r = 2 * this._room;
        const [min, nat] = super.vfunc_get_preferred_width(forHeight < 0 ? forHeight : forHeight + r);
        return [Math.max(0, min - r), Math.max(0, nat - r)];
    }

    vfunc_get_preferred_height(forWidth) {
        const r = 2 * this._room;
        const [min, nat] = super.vfunc_get_preferred_height(forWidth < 0 ? forWidth : forWidth + r);
        return [Math.max(0, min - r), Math.max(0, nat - r)];
    }

    get x() { return this.get_x() + (this.has_allocation() ? this._room : 0); }
    set x(v) { this.set_x(v); }
    get y() { return this.get_y() + (this.has_allocation() ? this._room : 0); }
    set y(v) { this.set_y(v); }
    get width() { return this.get_width() - (this.has_allocation() ? 2 * this._room : 0); }
    set width(v) { this.set_width(v); }
    get height() { return this.get_height() - (this.has_allocation() ? 2 * this._room : 0); }
    set height(v) { this.set_height(v); }

    vfunc_allocate(box) {
        const r = this._room;
        if (r) {
            box = box.copy();
            box.x1 -= r;
            box.y1 -= r;
            box.x2 += r;
            box.y2 += r;
        }
        super.vfunc_allocate(box);
    }
});

// natural size (preferred: also before the first allocation)
function natSize(actor) {
    return [actor.get_preferred_width(-1)[1], actor.get_preferred_height(-1)[1]];
}

// Glyph advances as the browser lays them out (fractional): Pango rounds each glyph position to a
// whole raster pixel by default, so a long or letter-spaced text came out several px narrower than
// in the designer and everything placed after or aligned to it shifted.
function unroundGlyphs(ct) {
    ct.get_pango_context()?.set_round_glyph_positions(false);
}

function label(text, style, params = {}) {
    // St does not include letter-spacing in the natural width,
    // so ellipsizing is disabled.
    const l = new RoomLabel({text, style, ...params});
    l.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    unroundGlyphs(l.clutter_text);
    return l;
}

function button(child, onClick, params = {}) {
    const b = new St.Button({
        child,
        reactive: true,
        can_focus: false,
        track_hover: true,
        ...params,
    });
    b.connect('clicked', onClick);
    return b;
}

// Only animate mapped actors: Clutter finishes transitions on unmapped actors immediately.
function whenMapped(actor, fn) {
    if (actor.mapped) {
        fn();
        return;
    }
    const id = actor.connect('notify::mapped', () => {
        if (!actor.mapped)
            return;
        actor.disconnect(id);
        fn();
    });
}

// Endless back-and-forth opacity animation
function pulse(actor, from, to, duration) {
    actor._algdmPulse = true;
    whenMapped(actor, () => {
        if (!actor._algdmPulse)
            return;
        actor.opacity = to;
        actor.ease({
            opacity: from,
            duration,
            mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
            repeatCount: -1,
            autoReverse: true,
        });
    });
}

function stopPulse(actor) {
    actor._algdmPulse = false;
    actor.remove_transition('opacity');
}

class ThemeBase {
    constructor(ctx) {
        this.ctx = ctx;
        GRID = ctx.textScale ?? 1;
        // thinnest border: 1 device px (borders step by 0.5 px; a 1 logical px floor would swallow the steps)
        this.hair = 1 / GRID;
        this.mon = ctx.monitor;
        this.W = this.mon.width;
        this.H = this.mon.height;
        this._timers = [];
        this.focused = false;
        this.textLength = 0;
    }

    _layout(name) {
        const over = this.ctx.layout?.[name] ?? {};
        const L = {...LAYOUTS[name]};
        for (const [k, v] of Object.entries(over)) {
            if (k in L && typeof v === 'number' && Number.isFinite(v))
                L[k] = v;
        }
        // old configs: widgetX / widgetTop in theme px (side margin from the aligned edge) -> widgetRect converts
        if (typeof over.widgetPosX !== 'number' && typeof over.widgetPosY !== 'number' &&
            (typeof over.widgetX === 'number' || typeof over.widgetTop === 'number')) {
            const [x, y] = [1380, 160];  // the old defaults
            L.legacyWidget = {x: typeof over.widgetX === 'number' ? over.widgetX : x, y: typeof over.widgetTop === 'number' ? over.widgetTop : y};
        }
        // old configs without dateX: the date followed the clock alignment (resolved in build)
        if (typeof over.dateX !== 'number') L.dateX = null;
        for (const k of ['dateX', 'dateY'])
            if (L[k] !== null) L[k] = Math.min(100, Math.max(0, L[k]));
        for (const [k, [lo, hi]] of Object.entries(AVATAR_LIMITS))
            L[k] = Math.min(hi, Math.max(lo, L[k]));
        // top bar button sizes: 1–5 × GNOME
        for (const k of ['a11yScale', 'kbdScale', 'qsScale'])
            if (typeof L[k] === 'number') L[k] = Math.min(5, Math.max(1, L[k]));
        return L;
    }

    _style(name) {
        const over = this.ctx.style?.[name] ?? {};
        const st = {overlay: STYLES[name].overlay, passwordChar: STYLES[name].passwordChar, fonts: {...STYLES[name].fonts},
            weights: {...STYLES[name].weights},
            colors: {...STYLES[name].colors}, opacity: {...STYLES[name].opacity}, shadow: {}};
        for (const k of SHADOW_CATS) {
            const sh = {...STYLES[name].shadow[k]}, o = over.shadow?.[k] ?? {};
            if (typeof o.on === 'boolean')
                sh.on = o.on;
            for (const f of ['x', 'y', 'blur', 'opacity']) {
                if (typeof o[f] === 'number' && Number.isFinite(o[f]))
                    sh[f] = Math.min(200, Math.max(f === 'blur' || f === 'opacity' ? 0 : -200, o[f]));
            }
            sh.opacity = Math.min(100, sh.opacity);
            if (typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color))
                sh.color = o.color;
            st.shadow[k] = sh;
        }
        // font weight per category: 100-900 in steps of 100
        for (const [k, v] of Object.entries(over.weights ?? {})) {
            if (k in st.weights && Number.isInteger(v) && v >= 100 && v <= 900 && v % 100 === 0)
                st.weights[k] = v;
        }
        for (const [k, v] of Object.entries(over.colors ?? {})) {
            if (k in st.colors && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v))
                st.colors[k] = v;
        }
        st.submit = SUBMIT_KINDS.includes(over.submit) ? over.submit : STYLES[name].submit;
        st.submitOn = typeof over.submitOn === 'boolean' ? over.submitOn : STYLES[name].submitOn;
        st.entryAlign = ENTRY_ALIGNS.includes(over.entryAlign) ? over.entryAlign : STYLES[name].entryAlign;
        st.submitText = typeof over.submitText === 'string' && over.submitText.trim().length > 0 && over.submitText.length <= 16
            ? over.submitText : STYLES[name].submitText;
        for (const [k, v] of Object.entries(over.opacity ?? {})) {
            if (k in st.opacity && typeof v === 'number' && Number.isFinite(v))
                st.opacity[k] = Math.min(100, Math.max(0, v));
        }
        if (PASSWORD_CHARS.includes(over.passwordChar))
            st.passwordChar = over.passwordChar;
        st.cursor = CURSORS.includes(over.cursor) ? over.cursor : STYLES[name].cursor;
        for (const k of ['clockFormat', 'dateFormat'])
            st[k] = typeof over[k] === 'string' && over[k].length > 0 && over[k].length <= 64 ? over[k] : STYLES[name][k];
        st.dateUpper = typeof over.dateUpper === 'boolean' ? over.dateUpper : STYLES[name].dateUpper;
        // username in capitals: off by default (user names are lower case; shown as they are)
        st.nameUpper = typeof over.nameUpper === 'boolean' ? over.nameUpper : STYLES[name].nameUpper;
        st.avatar = typeof over.avatar === 'boolean' ? over.avatar : STYLES[name].avatar;
        st.avatarPos = AVATAR_POS.includes(over.avatarPos) ? over.avatarPos : STYLES[name].avatarPos;
        st.datePlace = DATE_PLACES.includes(over.datePlace) ? over.datePlace : STYLES[name].datePlace;
        st.userPicker = USER_PICKERS.includes(over.userPicker) ? over.userPicker : STYLES[name].userPicker;
        for (const k of [...Object.keys(INDICATOR_STYLE), ...Object.keys(SHOW_STYLE), 'notListed', 'vignette']) {
            if (k.endsWith('Align'))  // top bar button anchor: left|center|right
                st[k] = ALIGNS.includes(over[k]) ? over[k] : STYLES[name][k];
            else
                st[k] = typeof over[k] === 'boolean' ? over[k] : STYLES[name][k];
        }
        if ('label' in STYLES[name]) {
            st.label = typeof over.label === 'boolean' ? over.label : STYLES[name].label;
            st.labelText = typeof over.labelText === 'string' && over.labelText.length <= LABEL_MAX ? over.labelText : STYLES[name].labelText;
        }
        st.align = {...STYLES[name].align};
        if (over.align && typeof over.align === 'object') {
            for (const k of ALIGN_ROWS) {
                if ((k === 'widgets' ? ['left', 'right'] : ALIGNS).includes(over.align[k]))
                    st.align[k] = over.align[k];
            }
        }
        if (typeof over.overlay === 'string' && /^#[0-9a-fA-F]{6}$/.test(over.overlay))
            st.overlay = over.overlay;
        for (const [k, v] of Object.entries(over.fonts ?? {})) {
            if (k in st.fonts && typeof v === 'string' && /^[\w .+-]{1,64}$/.test(v.trim()))
                st.fonts[k] = v.trim();
        }
        const ef = over.fonts?.error, ew = over.weights?.error;
        st.fonts.error = typeof ef === 'string' && /^[\w .+-]{1,64}$/.test(ef.trim()) ? ef.trim() : st.fonts.actions;
        st.weights.error = Number.isInteger(ew) && ew >= 100 && ew <= 900 && ew % 100 === 0 ? ew : st.weights.actions;
        // Outfit (the bundled default up to 1.0) is no longer installed: the system's Adwaita Sans, bold
        for (const k of Object.keys(st.fonts)) {
            if (st.fonts[k] === 'Outfit')
                [st.fonts[k], st.weights[k]] = ['Adwaita Sans', 700];
        }
        return st;
    }

    // Enabled top bar buttons, GNOME order: {id: statusArea role, free (own position), posX, posY (%), scale, color}
    indicatorSpecs() {
        return INDICATORS.filter(([key]) => this.st.topbarOn && this.st[key]).map(([key, id]) => ({
            // posX: % from the left edge; right-aligned: from the right edge (the button's right edge)
            id, free: this.st[`${key}Free`], posX: this.st[`${key}Align`] === 'right' ? 100 - this.L[`${key}PosX`] : this.L[`${key}PosX`], posY: this.L[`${key}PosY`], align: this.st[`${key}Align`] ?? 'center',
            scale: this.L.qsScale, color: this.col('qs'),  // one size for all four (with the DE switch)
            // color, padding, border, radius, background: shared by all four, from the qs keys
            padX: this.L.qsPadX, padY: this.L.qsPadY, border: this.L.qsBorder, radius: this.L.qsRadius ?? 100, gap: this.L[`${key}Gap`] ?? 0,
            bg: this.st.colors.qsBg, bgOpacity: this.st.opacity.qsBg / 100, line: this.col('qsLine'),
        }));
    }

    // Layer px per GNOME px of the system buttons and the DE switch: GNOME's size × Scale on a 2160 px
    // tall screen (device px), in proportion to the screen height on others, as everything else in the
    // design (theme units: H / 1080). Fixed GNOME px would be twice as big, relative to the screen, on a
    // 1080 px screen as on a 2160 px one, and buttons placed side by side there would overlap.
    sysUnit() {
        return this.L.qsScale * this.H / 2160;
    }

    // Keeps the buttons with their own position (and the DE switch) from overlapping: the screen's
    // aspect ratio (positions % of the width, sizes by the height) or a design's own close placement can
    // bring them together. Quick settings stays where it is (the starting point; else the first button),
    // the others, nearest first, move away from it along the axis they lie on, to a gap of 6 GNOME px.
    // items: {x, y, w, h, fixed?, anchor?}; x/y are updated. As the designer's spreadButtons.
    spreadButtons(items) {
        const gap = snap(6 * this.sysUnit());
        const a = items.find(i => i.anchor) ?? items.find(i => !i.fixed);
        if (!a)
            return;
        const cx = i => i.x + i.w / 2, cy = i => i.y + i.h / 2;
        const hits = (m, p) => m.x < p.x + p.w + gap && p.x < m.x + m.w + gap && m.y < p.y + p.h + gap && p.y < m.y + m.h + gap;
        const placed = items.filter(i => i.fixed || i === a);
        const movers = items.filter(i => !placed.includes(i))
            .sort((p, q) => Math.hypot(cx(p) - cx(a), cy(p) - cy(a)) - Math.hypot(cx(q) - cx(a), cy(q) - cy(a)));
        for (const m of movers) {
            const dx = (cx(m) - cx(a)) / this.W, dy = (cy(m) - cy(a)) / this.H;
            const across = Math.abs(dx) >= Math.abs(dy), dir = (across ? dx : dy) < 0 ? -1 : 1;
            for (let n = 0, p; n <= placed.length && (p = placed.find(q => hits(m, q))); n++) {
                if (across)
                    m.x = dir > 0 ? p.x + p.w + gap : p.x - gap - m.w;
                else
                    m.y = dir > 0 ? p.y + p.h + gap : p.y - gap - m.h;
            }
            m.x = snap(Math.min(Math.max(m.x, 0), Math.max(0, this.W - m.w)));
            m.y = snap(Math.min(Math.max(m.y, 0), Math.max(0, this.H - m.h)));
            placed.push(m);
        }
    }

    // lock screen: GNOME's notification/media box goes here
    widgetRect() {
        const w = this.L.widgetW * this.s, right = this.st.align.widgets === 'right', old = this.L.legacyWidget;
        if (old) {
            const x = old.x * this.s;
            return {x: right ? this.W - x - w : x, y: old.y * this.s, w};
        }
        return {x: this.posX(this.L.widgetPosX, w, this.st.align.widgets), y: this.posY(this.L.widgetPosY, 0), w};
    }

    // font size (theme units) + font category
    // weight: overrides the category weight (e.g. the bold GO button)
    f(size, extra = '', cat = 'actions', weight = this.st.weights[cat]) {
        const fam = this.st.fonts[cat];
        return `font-family: "${fam}"; font-weight: ${this.realWeight(fam, weight)}; font-size: ${px(size * this.s)}; ${extra}`;
    }

    // Nearest weight the font actually has. A missing weight (e.g. Ovo 700) would make fontconfig
    // synthesize bold (embolden), which bloats and rounds glyph shapes far more than browsers do.
    realWeight(fam, w) {
        this._weights ??= new Map();
        let ws = this._weights.get(fam);
        if (!ws) {
            ws = [];
            try {
                for (const face of PangoCairo.FontMap.get_default().get_family(fam)?.list_faces() ?? []) {
                    const d = face.describe();
                    if (!face.is_synthesized() && d.get_style() === Pango.Style.NORMAL)
                        ws.push(d.get_weight());
                }
            } catch (e) {
                console.warn(`algdm: font weights of ${fam}: ${e.message}`);
            }
            this._weights.set(fam, ws);
        }
        return ws.length ? ws.reduce((a, b) => Math.abs(b - w) < Math.abs(a - w) ? b : a) : w;
    }

    // Category color with opacity (mul: the theme's own dimming)
    col(cat, mul = 1) {
        return hexRgba(this.st.colors[cat], +(this.st.opacity[cat] / 100 * mul).toFixed(3));
    }

    // letter-spacing in px. St does not multiply it by the text raster scale (ceil(monitor scale)),
    // so on scale 1.5 or 2 only half of it would show.
    ls(v) {
        return `${Math.round(v * GRID)}px`;
    }

    // Text shadow as a CSS declaration ('' when off)
    sh(cat) {
        const v = this.st.shadow[cat];
        if (!v?.on)
            return '';
        const s = this.s;
        return ` text-shadow: ${spx(v.x * s)} ${spx(v.y * s)} ${spx(v.blur * s)} ${hexRgba(v.color, v.opacity / 100)};`;
    }

    // Box shadow (user picture) as a CSS declaration ('' when off)
    boxSh(cat) {
        const v = this.st.shadow[cat];
        if (!v?.on)
            return '';
        const s = this.s;
        return ` box-shadow: ${spx(v.x * s)} ${spx(v.y * s)} ${spx(v.blur * s)} ${hexRgba(v.color, v.opacity / 100)};`;
    }

    // Cursor actor in the chosen shape (null when off)
    cursorShape() {
        const fs = this.L.entrySize * this.s;
        const thin = Math.max(2, snap(fs * 0.09));
        return {
            underscore: [snap(fs * 0.6), Math.max(2, snap(fs * 0.1))],
            bar: [thin, snap(fs * 1.1)],
            block: [snap(fs * 0.6), snap(fs * 1.1)],
        }[this.st.cursor] ?? null;
    }

    // extra right padding so the cursor never overlaps the text (scrolling starts earlier)
    cursorReserve() {
        const sh = this.cursorShape();
        return sh ? this.cursorGap() + sh[0] : 0;
    }

    // the same behind the placeholder: no character gap before the cursor (as the designer)
    hintReserve() {
        const sh = this.cursorShape();
        return sh ? sh[0] + Math.max(0, this.cursorGap() - this.L.charSpacing * this.s) : 0;
    }

    // right inset kept free after the text: typed text or placeholder
    textReserve() {
        return this._typed ? this.cursorReserve() : this.hintReserve();
    }

    makeCursor(color) {
        const shape = this.cursorShape();
        if (!shape)
            return null;
        const c = new St.Widget({
            width: shape[0], height: shape[1], visible: false,
            style: `background-color: ${color};${this.boxSh('cursor')}`,  // glow: shadow 'cursor'
        });
        this.ctx.ui.add_child(c);
        return c;
    }

    _updateCursor() {
        if (!this.cursor)
            return;
        const show = this.focused && this.textLength > 0;
        if (show && !this.cursor.visible) {
            this.cursor.show();
            pulse(this.cursor, this.cursorPulse[0], 255, this.cursorPulse[1]);
        } else if (!show && this.cursor.visible) {
            stopPulse(this.cursor);
            this.cursor.hide();
        }
    }

    // x: position after the last character; gap: distance from it; maxX: right bound
    placeCursor(x, y, lineH) {
        if (!this.cursor)
            return;
        const fs = this.L.entrySize * this.s;
        const {width: w, height: h} = this.cursor;
        const cx = Math.min(x + this.cursorGap(), this.cursorMaxX() - w);
        const cy = this.st.cursor === 'underscore'
            ? y + lineH / 2 + fs * 0.42 - h
            : y + (lineH - h) / 2;
        this.cursor.set_position(snap(cx), snap(cy));
    }

    cursorGap() {
        return 0;
    }

    // typed characters: vertical offset (1080p px, ±20; the cursor keeps its place)
    pwOffset() {
        return snap(Math.min(20, Math.max(-20, this.L.pwOffsetY ?? 0)) * this.s);
    }

    cursorMaxX() {
        return Infinity;
    }

    // Row x: the align point (left edge / center / right edge) at pct % of the screen width.
    // Returns the left edge, clamped to the screen.
    posX(pct, w, align) {
        const X = pct / 100 * this.W - (align === 'right' ? w : align === 'center' ? w / 2 : 0);
        return snap(Math.min(Math.max(X, 0), Math.max(0, this.W - w)));
    }

    // align -> Clutter.ActorAlign
    actorAlign(align) {
        return {left: Clutter.ActorAlign.START, center: Clutter.ActorAlign.CENTER, right: Clutter.ActorAlign.END}[align];
    }

    // Row top at pct % of the screen height, clamped to the screen
    posY(pct, h) {
        return snap(Math.min(Math.max(pct / 100 * this.H, 0), Math.max(0, this.H - h)));
    }

    // natural-size row (clock, bottom bar): repositioned on size change
    placeRow(actor, pctX, pctY, align) {
        const place = () => {
            const [w, h] = natSize(actor);
            actor.set_position(this.posX(pctX, w, align), this.posY(pctY, h));
        };
        actor.connect('notify::width', place);
        actor.connect('notify::height', place);
        place();
    }

    // Submit button content: custom text or icon in the chosen color
    submitChild() {
        const size = this.L.submitSize * this.s;
        const color = this.st.colors.arrow;
        if (this.st.submit !== 'text') {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" ` +
                `stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SUBMIT_ICONS[this.st.submit]}</svg>`;
            return new St.Icon({
                gicon: Gio.BytesIcon.new(new GLib.Bytes(new TextEncoder().encode(svg))),
                icon_size: Math.max(8, Math.round(size * 1.5)),
                y_align: Clutter.ActorAlign.CENTER,
                style: this.sh('arrow').replace('text-shadow', 'icon-shadow'),
            });
        }
        return label(this.st.submitText, this.f(this.L.submitSize,
            `color: ${color}; letter-spacing: ${this.ls((this.L.submitSpacing ?? 3) * this.s)};${this.sh('arrow')}`, 'arrow'), {y_align: Clutter.ActorAlign.CENTER});
    }

    // submit button opacity (0-255); idle: multiplier for the resting state
    submitOpacity(active, idle) {
        return Math.round(255 * this.st.opacity.arrow / 100 * (active ? 1 : idle));
    }

    // mirrored layout: the actor's right edge stays at x even when its width changes
    pinRight(actor, rightX) {
        const place = () => (actor.x = snap(rightX - natSize(actor)[0]));
        actor.connect('notify::width', place);
        place();
    }

    // horizontal alignment within [l, r], re-applied on size change
    pinAlign(actor, l, r, align) {
        const place = () => {
            const w = natSize(actor)[0];
            actor.x = snap(align === 'right' ? r - w : align === 'center' ? (l + r - w) / 2 : l);
        };
        actor.connect('notify::width', place);
        place();
    }

    // entry left padding: entryPadL, or more to center / right-align the text (entryAlign)
    entryPadL() {
        return this._padL ?? this.basePadL();
    }

    basePadL() {
        return this.L.entryPadL * this.s;
    }

    // inner right padding (the text stops there); at least the room of GNOME's show-password icon
    padR() {
        const pk = this.peekSpec();
        return Math.max(this.L.entryPadR * this.s, pk ? pk.need : 0);
    }

    // GNOME's show-password icon at the field's right end (this.peek: set by the extension while it
    // shows): size, inset from the border, room it needs (inset + icon + gap before the text); null when off
    peekSpec() {
        return this.peek ? this.peekBox() : null;
    }

    // the icon's place, also while it is off (the sign-in spinner takes it)
    peekBox() {
        const s = this.s, size = snap(PEEK.size * s), inset = snap(PEEK.inset * s);
        return {size, inset, need: inset + size + snap(PEEK.gap * s)};
    }

    // the icon's style (its color and opacity follow the submit button's)
    peekStyle() {
        const pk = this.peekSpec();
        return pk ? `icon-size: ${px(pk.size)}; width: ${px(pk.size)}; height: ${px(pk.size)}; padding: 0; margin: 0; color: ${this.col('arrow')};` : null;
    }

    // field border width (padding starts inside it)
    entryBorder() {
        return 0;
    }

    entryAlign() {
        const a = this.st.entryAlign;
        return a === 'auto' ? (this.st.align.user === 'center' ? 'center' : 'left') : a;
    }

    // textW: width of the typed text (typed) or of the placeholder; true if the padding changed
    centerEntry(textW, typed) {
        const min = this.basePadL(), align = this.entryAlign(), was = this._typed;
        this._typed = typed;
        let l = min;
        if (align !== 'left') {
            const fw = this.promptRect().w - 2 * this.entryBorder(), max = fw - this._submitReserve() - this.textReserve() - textW;
            const cur = typed ? this.cursorReserve() : 0;  // text + cursor centered together
            l = snap(Math.max(min, align === 'right' ? max : Math.min((fw - textW - cur) / 2, max)));
        }
        if (l === this.entryPadL() && typed === was)
            return false;
        this._padL = l;
        return true;
    }

    // error message alignment relative to the entry (left|center|right)
    messageAlign() {
        return this.st.align.user;
    }

    // Avatar geometry (px); null when off. above: height taken above the name; extra: how much
    // taller than the name line an inline avatar is (the name moves down by half, the entry by all)
    avatarSpec(nameLineH) {
        if (!this.st.avatar)
            return null;
        const k = this.H / 1080, L = this.L;
        const size = snap(L.avatarSize * k), gap = snap(L.avatarGap * k);
        const above = this.st.avatarPos === 'above';
        return {size, gap, above, aboveH: above ? size + gap : 0, extra: above ? 0 : Math.max(0, size - nameLineH),
            border: L.avatarBorder > 0 ? Math.max(this.hair, snap(L.avatarBorder * k)) : 0,
            radius: snap(size / 2 * L.avatarRadius / 100)};
    }

    // Avatar actor (click switches user, like the name); picture set by setUserName
    makeAvatar() {
        const a = this.av;
        if (!a)
            return;
        this.avatar = button(null, () => this.toggleUserMenu(), {width: a.size, height: a.size});
        this.ctx.ui.add_child(this.avatar);
        this._setAvatar(null);
    }

    _setAvatar(file) {
        const a = this.av, av = this.avatar;
        if (!av)
            return;
        const base = `border-radius: ${a.radius}px; border: ${a.border}px solid ${this.col('avatarBorder')};${this.boxSh('avatar')}`;
        // AccountsService icon (/var/lib/AccountsService/icons/<user>); fallback: symbolic silhouette
        const ok = typeof file === 'string' && /^\/[\w/.@+-]+$/.test(file) && GLib.file_test(file, GLib.FileTest.IS_REGULAR);
        if (ok) {
            av.set_child(null);
            av.set_style(`${base} background-image: url("file://${file}"); background-size: cover; background-position: center;`);
        } else {
            av.set_style(`${base} background-color: ${hexRgba(this.st.colors.name, 0.12)};`);
            av.set_child(new St.Icon({
                icon_name: 'avatar-default-symbolic', icon_size: Math.round(a.size * 0.6),
                x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
                style: `color: ${this.col('name')};`,
            }));
        }
    }

    // User name + avatar within [l, r] (user row alignment); re-run on name width change
    placeUserRow(l, r) {
        const a = this.av, align = this.st.align.user, btn = this.userBtn;
        const [nw, nh] = natSize(btn);
        const inline = a && !a.above, after = inline && this.st.avatarPos === 'after';
        const w = nw + (inline ? a.size + a.gap : 0);
        let x = align === 'left' ? l : align === 'center' ? (l + r - w) / 2 : r - w;
        if (inline) {
            this.avatar.set_position(snap(after ? x + nw + a.gap : x), snap(this.nameRowY + (this.nameRowH - a.size) / 2));
            if (!after)
                x += a.size + a.gap;
        } else if (a) {
            const ax = align === 'left' ? l : align === 'center' ? (l + r - a.size) / 2 : r - a.size;
            this.avatar.set_position(snap(ax), snap(this.avatarTop));
        }
        btn.set_position(snap(x), snap(this.nameRowY + (this.nameRowH - nh) / 2));
    }

    // Colored dimming layer directly above the video: flat, or a vignette (transparent center, the color at the edges)
    addOverlay() {
        const a = Math.min(100, Math.max(0, this.L.overlayOpacity)) / 100;
        if (a <= 0)
            return;
        if (!this.st.vignette) {
            this.ctx.decor.add_child(new St.Widget({
                x: 0, y: 0, width: this.W, height: this.H,
                style: `background-color: ${hexRgba(this.st.overlay, a)};`,
            }));
            return;
        }
        const [r, g, b] = [1, 3, 5].map(i => parseInt(this.st.overlay.slice(i, i + 2), 16) / 255);
        const stops = vignetteStops(this.L.overlayFalloff);
        const area = new St.DrawingArea({x: 0, y: 0, width: this.W, height: this.H});
        area.connect('repaint', () => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            // ellipse with the screen's aspect ratio, reaching the color exactly at the corners
            cr.translate(w / 2, h / 2);
            cr.scale(w / 2, h / 2);
            const pat = new Cairo.RadialGradient(0, 0, 0, 0, 0, Math.SQRT2);
            for (const [off, k] of stops)
                pat.addColorStopRGBA(off, r, g, b, a * k);
            cr.setSource(pat);
            cr.paint();
            cr.$dispose();
        });
        this.ctx.decor.add_child(area);
    }

    addTimer(seconds, fn) {
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            fn();
            return GLib.SOURCE_CONTINUE;
        });
        this._timers.push(id);
    }

    // Luxon-token clock/date (system locale)
    clockText() {
        return luxonFormat(new Date(), this.st.clockFormat, LOCALE);
    }

    dateText() {
        const t = luxonFormat(new Date(), this.st.dateFormat, LOCALE);
        return this.st.dateUpper ? t.toUpperCase() : t;
    }

    // Overridden by subclasses
    build() {}
    promptRect() {
        return {x: 0, y: 0, w: 300};
    }

    entryStyle() {
        return '';
    }

    messageStyle() {
        return '';
    }

    hint() {
        return null;
    }

    setUserName(_name, _icon) {}

    // ---- user picker (login screen only; hidden with fewer than 2 users) ----
    // users: [{id, name, icon}] most recent login first; current: the selected id
    setUsers(users, current) {
        if (this.ctx.lock)
            return;
        this.users = users;
        this.currentUser = current;
        const multi = users.length > 1;
        if (this.chevron)
            this.chevron.visible = multi && this.st.userPicker === 'list';
        if (this.userBtn)
            this.userBtn.accessible_name = multi ? `${this.userLabel.text}, ${users.length}` : this.userLabel.text;
        this._buildUserRow();
        if (this._userMenu) {
            this.closeUserMenu();
            this.toggleUserMenu();
        }
    }

    // round picture: the account icon, else the initial on a tinted disc
    _userDisc(u, size, current) {
        const ok = typeof u.icon === 'string' && /^\/[\w/.@+-]+$/.test(u.icon) && GLib.file_test(u.icon, GLib.FileTest.IS_REGULAR);
        const ring = current ? `border: ${px(Math.max(2, size / 18))} solid ${this.col('avatarBorder')};` : 'border: 0;';
        const disc = new St.Bin({width: size, height: size,
            style: `border-radius: ${px(size / 2)}; ${ring} ${ok
                ? `background-image: url("file://${u.icon}"); background-size: cover; background-position: center;`
                : `background-color: ${hexRgba(this.st.colors.name, 0.16)};`}`});
        if (!ok) {
            disc.set_child(new St.Label({text: [...(u.name || '?').trim()][0]?.toUpperCase() ?? '?',
                x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
                style: this.f(size * 0.42 / this.s, `color: ${this.col('name')};`, 'name', 700)}));
        }
        return disc;
    }

    toggleUserMenu() {
        if (this.closeUserMenu() || this.ctx.lock || this.st.userPicker !== 'list' || !(this.users?.length > 1))
            return;
        const s = this.s;
        this._openMenu(this.userBtn, this.st.align.user, this.users.map(u => {
            const cur = u.id === this.currentUser;
            const row = new St.BoxLayout({style: `spacing: ${px(12 * s)};`});
            row.add_child(this._userDisc(u, Math.round(30 * s), cur));
            row.add_child(new St.Label({text: u.name, y_align: Clutter.ActorAlign.CENTER,
                style: this.f(15, `color: ${cur ? this.c.accent : this.col('name')};`, 'name', cur ? 700 : 400)}));
            return {child: row, name: u.name, pick: () => cur || this.ctx.actions.selectUser(u.id)};
        }));
    }

    // DE switch: GDM's sessions under the gear, the active one highlighted
    toggleSessionMenu() {
        if (this.closeUserMenu() || this.ctx.lock)
            return;
        const s = this.s;
        this._openMenu(this.gearBtn, this.st.align.actions, this.ctx.actions.sessions().map(x => ({
            name: x.name, pick: () => x.active || this.ctx.actions.selectSession(x.id),
            child: new St.Label({text: x.name, y_align: Clutter.ActorAlign.CENTER,
                style: `padding-left: ${px(6 * s)}; ` + this.f(15, `color: ${x.active ? this.c.accent : this.col('name')};`, 'name', x.active ? 700 : 400)}),
        })));
    }

    // popup list under btn (above it when it would leave the screen); items: {child, name, pick}
    _openMenu(btn, align, items) {
        const s = this.s, ui = this.ctx.ui;
        // click anywhere else closes it
        this._userCatcher = new St.Button({reactive: true, can_focus: false, x: 0, y: 0, width: this.W, height: this.H});
        this._userCatcher.connect('clicked', () => this.closeUserMenu());
        ui.add_child(this._userCatcher);
        const menu = new St.BoxLayout({vertical: true, reactive: true,
            style: `background-color: rgba(12,14,18,0.86); border: 1px solid rgba(255,255,255,0.08); border-radius: ${px(14 * s)};
                padding: ${px(6 * s)}; spacing: ${px(2 * s)}; box-shadow: 0 ${px(8 * s)} ${px(28 * s)} rgba(0,0,0,0.45);`});
        const item = bg => `padding: ${px(7 * s)} ${px(14 * s)} ${px(7 * s)} ${px(8 * s)}; border-radius: ${px(9 * s)};
            background-color: ${bg ? 'rgba(255,255,255,0.09)' : 'transparent'};`;
        for (const it of items) {
            const b = new St.Button({child: it.child, reactive: true, can_focus: true, track_hover: true, accessible_name: it.name,
                x_align: Clutter.ActorAlign.FILL, style: item(false)});
            b.connect('notify::hover', () => b.set_style(item(b.hover || b.has_key_focus())));
            b.connect('key-focus-in', () => b.set_style(item(true)));
            b.connect('key-focus-out', () => b.set_style(item(b.hover)));
            b.connect('clicked', () => {
                this.closeUserMenu();
                it.pick();
            });
            menu.add_child(b);
        }
        menu.connect('key-press-event', (_a, ev) => {
            if (ev.get_key_symbol() !== Clutter.KEY_Escape)
                return Clutter.EVENT_PROPAGATE;
            this.closeUserMenu();
            this.ctx.actions.focusEntry?.();
            return Clutter.EVENT_STOP;
        });
        ui.add_child(menu);
        this._userMenu = menu;
        const [mw, mh] = natSize(menu), [nw, nh] = natSize(btn);
        const x = align === 'left' ? btn.x : align === 'center' ? btn.x + (nw - mw) / 2 : btn.x + nw - mw;
        let y = btn.y + nh + 8 * s;
        if (y + mh > this.H - 8 * s)
            y = btn.y - mh - 8 * s;
        menu.set_position(snap(Math.min(this.W - mw - 8 * s, Math.max(8 * s, x))), snap(Math.max(8 * s, y)));
        menu.opacity = 0;
        menu.translation_y = -6 * s;
        whenMapped(menu, () => menu.ease({opacity: 255, translation_y: 0, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUART}));
        menu.get_child_at_index(0)?.grab_key_focus();
    }

    // true when it was open
    closeUserMenu() {
        if (!this._userMenu)
            return false;
        this._userMenu.destroy();
        this._userCatcher.destroy();
        this._userMenu = this._userCatcher = null;
        return true;
    }

    // 'avatars': every user's picture in a row under the password field and its message
    _buildUserRow() {
        this._userRow?.destroy();
        this._userRow = null;
        if (this.st.userPicker !== 'avatars' || !(this.users?.length > 1) || this.entryTop === undefined) {
            this._placeNotListed?.();
            return;
        }
        const s = this.s, size = Math.round(40 * s);
        const row = new St.BoxLayout({style: `spacing: ${px(12 * s)};`});
        for (const u of this.users) {
            const cur = u.id === this.currentUser;
            const b = new St.Button({child: this._userDisc(u, size, cur), reactive: true, can_focus: false, track_hover: true,
                accessible_name: u.name, opacity: cur ? 255 : 150});
            b.connect('notify::hover', () => b.ease({opacity: cur || b.hover ? 255 : 150, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD}));
            b.connect('clicked', () => cur || this.ctx.actions.selectUser(u.id));
            row.add_child(b);
        }
        this.ctx.ui.add_child(row);
        this._userRow = row;
        const [rw] = natSize(row), align = this.st.align.user, l = this.left, r = this.left + this.boxW;
        const y = this.entryTop + this.entryH + (this.L.msgGap + this.L.msgSize * 1.4) * s + 16 * s;
        row.set_position(snap(align === 'left' ? l : align === 'center' ? (l + r - rw) / 2 : r - rw), snap(y));
        this._placeNotListed?.();
    }

    // login screen bottom bar: GNOME's "Not listed?" (style notListed, on by default)
    _notListedItem(cased = t => t) {
        return this.ctx.notListed && this.st.notListed ? [[cased(TEXT.notListed()), 'notListed']] : [];
    }
    setSessionName(_name) {}
    onFocus(_focused) {}
    onText(_len) {}

    destroy() {
        this._timers.forEach(id => GLib.source_remove(id));
        this._timers = [];
    }
}

// RIVER (the River design's layout; for now every design uses it)
class RiverTheme extends ThemeBase {
    constructor(ctx) {
        super(ctx);
        this.s = this.H / 1080;
        this.c = {secondary: '#a89e8d', accent: '#f7c594'};
        this.L = this._layout('river');
        this.st = this._style('river');
        this.passwordChar = this.st.passwordChar;
    }

    build() {
        const {s, W, H, c, L} = this;
        const {decor, ui} = this.ctx;
        const {clock: ac, user: au, actions: aa} = this.st.align;
        const ma = aa === 'right';

        decor.add_style_class_name('algdm-bg-river');
        this.addOverlay();

        // Warm tone
        decor.add_child(new St.Widget({
            x: 0, y: 0, width: W, height: H, opacity: 46,
            style: 'background-gradient-direction: vertical; background-gradient-start: rgba(247,197,148,0); background-gradient-end: rgba(247,197,148,0.2);',
        }));

        // Floating dust particles
        this._motes = [];
        for (let i = 0; i < 24; i++) {
            const sz = (1.5 + Math.random() * 2.5) * s;
            const mote = new St.Widget({
                width: sz, height: sz, opacity: 0,
                style: `background-color: rgba(255,240,212,0.12); border-radius: ${px(sz / 2)};`,
            });
            decor.add_child(mote);
            this._motes.push(mote);
            this._animateMote(mote);
        }

        // Clock + date
        const place = this.st.datePlace, side = place === 'before' || place === 'after';
        const clockBox = new St.BoxLayout({
            orientation: side ? Clutter.Orientation.HORIZONTAL : Clutter.Orientation.VERTICAL,
            style: `spacing: ${px((L.clockGap ?? 2) * s)};`,
        });
        // text-align: a format may hold line breaks, its lines follow the row alignment (St sets the
        // ClutterText line alignment from it, overriding one set directly)
        this.clock = label('', this.f(L.clockSize, `color: ${this.col('clock')}; text-align: ${ac}; ${this.sh('clock')}`, 'clock'));
        this.clock.opacity = 242;
        this.date = label('', this.f(L.dateSize, `color: ${this.col('date')}; text-align: ${ac}; ${this.sh('date')} letter-spacing: ${this.ls(8 * s)}; padding-left: ${px(ac === 'left' && !side ? 6 * s : 0)};`, 'date'));
        for (const l of place === 'before' || place === 'above' ? [this.date, this.clock] : [this.clock, this.date])
            clockBox.add_child(l);
        this.clock.visible = this.st.clockOn;
        this.date.visible = this.st.dateOn;
        clockBox.visible = this.st.clockOn || this.st.dateOn;
        ui.add_child(clockBox);
        this.clockBox = clockBox;  // a click opens GNOME's calendar (extension.js _hookCalendar)
        this.clock.x_align = this.date.x_align = this.actorAlign(ac);
        if (side) this.clock.y_align = this.date.y_align = Clutter.ActorAlign.CENTER;

        this.placeRow(clockBox, L.clockPosX, L.clockPosY, ac);
        // date offset along the clock (0–100 %): a translation, the box size stays
        const dateX = L.dateX ?? {left: 0, center: 50, right: 100}[ac] ?? 0;
        const placeDate = () => {
            const c = this.clock, d = this.date;
            if (!c.visible || !d.visible) { d.translation_x = d.translation_y = 0; return; }
            if (side) d.translation_y = snap(c.y + (L.dateY ?? 50) / 100 * (c.height - d.height) - d.y);
            else d.translation_x = snap(c.x + dateX / 100 * (c.width - d.width) - d.x);
        };
        for (const a of [this.clock, this.date])
            a.connect('notify::allocation', placeDate);
        const tick = () => {
            // St has no line-height: a Pango span sets it. Absolute (1024ths of a raster px, as CSS: factor ×
            // font size); a Pango factor would multiply the font's own line height (taller box than the designer).
            const ts = this.ctx.textScale ?? 1;
            const lh = (l, t, f, size) => l.clutter_text.set_markup(
                `<span line_height="${Math.round(f * size * s * ts * 1024)}">${GLib.markup_escape_text(t, -1)}</span>`);
            lh(this.clock, this.clockText(), L.clockLine ?? 1.25, L.clockSize);
            lh(this.date, this.dateText(), L.dateLine ?? 1.3, L.dateSize);
        };
        tick();
        this.addTimer(1, tick);
        pulse(this.clock, 224, 242, 5000);

        // Login block: align point at userPosX, top at userPosY
        this.boxW = L.boxW * s;
        const nameH = L.nameSize * 1.3 * s;
        this.av = this.avatarSpec(nameH);
        const aboveH = this.av?.aboveH ?? 0, extra = this.av?.extra ?? 0;
        // greeting: may hold line breaks; its lines + the gap to the name
        const labelText = this.st.labelText || TEXT.welcome().toUpperCase();
        const labelH = this.st.label ? (L.labelSize * 1.3 * labelText.split('\n').length + (L.labelGap ?? 4)) * s : 0;
        const blockH = labelH + nameH + extra + L.nameGap * s + L.entryH * s;
        this.left = this.posX(L.userPosX, this.boxW, au);  // left edge of the login block
        const left = this.left, blockR = this.left + this.boxW;
        // avatar above: grows upward from the label (kept on screen)
        const top = Math.max(aboveH, this.posY(L.userPosY, blockH));
        this.avatarTop = top - aboveH;
        this.entryTop = top + labelH + nameH + extra + L.nameGap * s;
        this.entryH = L.entryH * s;

        if (this.st.label) {
            const opLabel = label(labelText, this.f(L.labelSize, `color: ${this.col('label')}; text-align: ${au}; letter-spacing: ${this.ls(2 * s)};${this.sh('label')}`, 'label'), {
                x: left, y: top,
            });
            ui.add_child(opLabel);
            this.pinAlign(opLabel, left, blockR, au);
        }
        this.userLabel = label('', this.f(L.nameSize, `letter-spacing: ${this.ls(s)}; color: ${this.col('name')}; ${this.sh('name')}`, 'name'));
        // the chevron says "more users" (shown by setUsers when there are 2+)
        this.chevron = new St.Icon({icon_name: 'pan-down-symbolic', icon_size: Math.round(L.nameSize * 0.7 * s),
            y_align: Clutter.ActorAlign.CENTER, visible: false, style: `color: ${this.col('name', 0.6)};`});
        const nameRow = new St.BoxLayout({style: `spacing: ${px(L.nameSize * 0.3 * s)};`});
        nameRow.add_child(this.userLabel);
        nameRow.add_child(this.chevron);
        // the name's line box (nameSize × 1.3, as the designer's line-height): the name and an inline
        // avatar sit centered in it, as CSS centers a line's glyphs (placeUserRow)
        this.nameRowY = top + labelH + extra / 2;
        this.nameRowH = nameH;
        this.userBtn = button(nameRow, () => this.toggleUserMenu(), {x: left, y: snap(this.nameRowY)});
        this.userBtn.connect('notify::hover', () => {
            const hover = this.userBtn.hover && this.st.userPicker === 'list' && this.users?.length > 1;
            this.userLabel.set_style(this.f(this.L.nameSize, `letter-spacing: ${this.ls(s)}; color: ${hover ? c.accent : this.col('name')}; ${this.sh('name')}`, 'name'));
            this.chevron.set_style(`color: ${hover ? c.accent : this.col('name', 0.6)};`);
        });
        ui.add_child(this.userBtn);
        this.makeAvatar();
        this.userBtn.connect('notify::width', () => this.placeUserRow(left, blockR));
        this.placeUserRow(left, blockR);

        // Submit button (GO by default), inside the entry on the right
        this.go = button(this.submitChild(),
            () => this.ctx.actions.submit(), {opacity: 0});
        this.go.visible = this.st.submitOn;
        ui.add_child(this.go);
        this.go.connect('notify::width', () => this._placeGo());
        this._placeGo();

        // Glowing cursor
        this.cursorPulse = [38, 700];
        this.cursor = this.makeCursor(this.col('password'));

        // "Not listed?" (lock screen: "Switch User"): under the password field and its message, aligned like the user row
        const [nlText, nlAct] = (this.ctx.lock
            ? (this.ctx.canSwitchUser && this.st.notListed ? [[TEXT.switchUser(), 'switchUser']] : [])
            : this._notListedItem())[0] ?? [];
        if (nlAct) {
            const l = label(nlText.toUpperCase(), this._barStyle(false), {y_align: Clutter.ActorAlign.CENTER});
            this._notListedBtn = button(l, () => this.ctx.actions[nlAct]());
            this._notListedBtn.connect('notify::hover', () => l.set_style(this._barStyle(this._notListedBtn.hover)));
            ui.add_child(this._notListedBtn);
            this._placeNotListed();
        }

        // DE switch: gear opening GDM's session list (login screen only, with more than one session).
        // One of the system buttons: their size, box and colors (the qs keys), shown with them (topbarOn).
        if (!this.ctx.lock && this.st.barOn && this.st.topbarOn && this.ctx.actions.sessions().length > 1) {
            const D = this.sysUnit(), u = v => snap(v * D);
            const gear = new St.Icon({icon_name: 'emblem-system-symbolic', icon_size: Math.round(16 * D),
                style: `color: ${this.col('qs')}; margin: 0; padding: 0;`});
            this.gearBtn = button(gear, () => this.toggleSessionMenu(), {can_focus: true, accessible_name: TEXT.session()});
            this.gearBtn.set_style(this._gearStyle(false, u));
            this.gearBtn.connect('notify::hover', () => this.gearBtn.set_style(this._gearStyle(this.gearBtn.hover, u)));
            ui.add_child(this.gearBtn);
            this.placeRow(this.gearBtn, L.barPosX, L.barPosY, aa);
        }

        this.onFocus(false);
    }

    _placeNotListed() {
        const b = this._notListedBtn, s = this.s;
        if (!b)
            return;
        let y = this.entryTop + this.entryH + (this.L.msgGap + this.L.msgSize * 1.4) * s;
        if (this._userRow)
            y += 16 * s + natSize(this._userRow)[1];
        const [w] = natSize(b), align = this.st.align.user, l = this.left, r = this.left + this.boxW;
        b.set_position(snap(align === 'left' ? l : align === 'center' ? (l + r - w) / 2 : r - w), snap(y + this.L.notListedGap * s));
    }

    // the DE switch's box: as the borrowed system buttons (extension.js _borrowIndicators); u: GNOME px × Scale
    _gearStyle(hover, u) {
        const L = this.L, op = this.st.opacity.qsBg / 100;
        const bw = L.qsBorder > 0 ? Math.max(this.hair, u(L.qsBorder)) : 0;
        const bg = !hover ? hexRgba(this.st.colors.qsBg, op) : op < 0.01 ? 'rgba(255,255,255,0.17)' : hexRgba(this.st.colors.qsBg, Math.min(1, op + 0.17));
        return `height: ${u(26 + 2 * L.qsPadY)}px; padding: 0 ${u(L.qsPadX) + bw}px; border-radius: ${u((13 + L.qsPadY) * (L.qsRadius ?? 100) / 100)}px; ` +
            `border: 0; box-shadow: ${bw ? `inset 0 0 0 ${bw}px ${this.col('qsLine')}` : 'none'}; background-color: ${bg};`;
    }

    _barStyle(hover) {
        return this.f(this.L.barSize, `letter-spacing: ${this.ls(2 * this.s)}; color: ${hover ? this.c.accent : this.col('actions')}; ${this.sh('actions')}`);
    }

    _animateMote(mote) {
        const {W, H} = this;
        const sx0 = Math.random() * W * 0.7 + W * 0.1;
        const sx = this.st.align.user === 'right' ? W - sx0 : sx0;
        const sy = Math.random() * H;
        const dr = (Math.random() - 0.5) * 40;
        const dur = 14000 + Math.random() * 16000;
        const delay = Math.random() * dur;
        mote.set_position(sx, sy);
        mote.opacity = 0;
        whenMapped(mote, () => {
            mote.ease({
                x: sx + dr, y: sy - 100,
                duration: dur, delay,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                repeatCount: -1,
            });
            mote.ease({
                opacity: 102,
                duration: dur / 2, delay,
                mode: Clutter.AnimationMode.EASE_IN_OUT_SINE,
                repeatCount: -1,
                autoReverse: true,
            });
        });
    }

    _placeGo() {
        const [, natW] = this.go.get_preferred_width(-1);
        const [, natH] = this.go.get_preferred_height(-1);
        // outside the field, after its right edge (the right text inset does not move it)
        this.go.set_position(snap(this.left + this.boxW + SUBMIT_GAP * this.s), snap(this.entryTop + (this.entryH - natH) / 2));
    }

    // border width: entryBorder (1080p px, 0 = none), at least 1 px when on
    entryBorder() {
        const b = this.L.entryBorder ?? 1;
        return b > 0 ? Math.max(this.hair, snap(b * this.s)) : 0;
    }

    // the button sits outside the field: only the right text inset
    _submitReserve() {
        return this.padR();
    }

    promptRect() {
        return {x: this.left, y: this.entryTop, w: this.boxW};
    }

    // peek: the style of the entry showing the show-password icon (it sits inside the right padding:
    // the padding ends at the icon, the spacing fills the rest, so the text stops at the same place)
    entryStyle(peek = false) {
        const s = this.s, pk = peek ? this.peekSpec() : null;
        const border = this.col(this.focused ? 'lineFocus' : 'line'), bw = this.entryBorder();
        const right = this._submitReserve() + this.textReserve();
        const padRight = pk ? `${px(pk.inset + bw)}; spacing: ${px(right - pk.inset - pk.size)}` : px(right + bw);
        return `${this.f(this.L.entrySize, '', 'placeholder')} height: ${px(this.entryH)}; min-height: ${px(this.entryH)};` +
            ` padding: 0 0 0 ${px(this.entryPadL() + bw)}; padding-right: ${padRight}; margin: 0;` +
            // the border is an inset shadow (St rounds border widths to whole layer px; a shadow's spread is
            // exact): the padding starts inside it, as inside a border
            ` background-color: ${this.col('field')}; border: 0; box-shadow: ${bw ? `inset 0 0 0 ${bw}px ${border}` : 'none'}; border-radius: ${px(this.entryH / 2 * (this.L.entryRadius ?? 16) / 100)};` +
            ` color: ${this.col('password')}; ${this.sh('password')} caret-color: transparent; caret-size: 0; letter-spacing: ${this.ls(this.L.charSpacing * s)};` +
            ` selection-background-color: rgba(247,197,148,0.4); selected-color: ${this.col('password')};`;
    }

    hint() {
        const size = this.L.placeholderSize ?? 12;  // letter spacing stays a third of the size (4 px at 12 px)
        return {text: TEXT.password().toUpperCase(), style: this.f(size, `color: ${this.col('placeholder')}; ${this.sh('placeholder')} letter-spacing: ${this.ls(size / 3 * this.s)}; padding: 0; margin: 0;`, 'placeholder')};
    }

    messageStyle() {
        const s = this.s;
        return `${this.f(this.L.msgSize, '', 'error')} color: ${this.col('error')}; ${this.sh('error')} text-align: ${this.messageAlign()}; min-height: 0; padding-top: ${px(this.L.msgGap * s)};`;
    }

    setUserName(name, icon) {
        const text = name || TEXT.username();
        this.userLabel.text = this.st.nameUpper ? text.toUpperCase() : text;
        this._setAvatar(icon);
    }

    onFocus(focused) {
        this.focused = focused;
        this.ctx.restyleEntry?.();
        this._updateCursor();
    }

    onText(len) {
        this.textLength = len;
        this.go.ease({opacity: this.submitOpacity(len > 0, 0), duration: 350, mode: Clutter.AnimationMode.EASE_OUT_QUART});
        this._updateCursor();
    }

    // as far from the last character as the characters are from each other (min 2 px)
    cursorGap() {
        return Math.max(2, this.L.charSpacing) * this.s;
    }

    // stop before the submit button
    cursorMaxX() {
        return this.left + this.boxW - this._submitReserve();
    }

    destroy() {
        this._motes?.forEach(m => m.remove_all_transitions());
        this.closeUserMenu();
        super.destroy();
    }
}

export const THEMES = {
    'river': RiverTheme,
};
