// Animated Login for GDM. session-mode gdm: greeter (LoginDialog); user/unlock-dialog: lock screen (UnlockDialog).
// Config: /etc/algdm/config.json; the "lock" branch overrides the login settings for the lock screen.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';
import St from 'gi://St';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Pango from 'gi://Pango';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getInputSourceManager} from 'resource:///org/gnome/shell/ui/status/keyboard.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';
import * as ScreenShield from 'resource:///org/gnome/shell/ui/screenShield.js';
import * as Animation from 'resource:///org/gnome/shell/ui/animation.js';
import {AuthPromptStatus} from 'resource:///org/gnome/shell/gdm/authPrompt.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {VideoBackground} from './video.js';
import {ImageBackground} from './image.js';
import {THEMES, iconOptical, snap} from './themes.js';

const CONFIG_PATH = GLib.getenv('ALGDM_CONFIG') || '/etc/algdm/config.json';
const DEFAULTS = {
    theme: 'river',
    video: '/usr/local/share/algdm/videos/river.webm',
    background: 'video',  // 'video' | 'image'
    image: '',
    hidePanel: true,
};

const LOG_FILE = GLib.getenv('ALGDM_LOG');  // tests only
const log = msg => {
    console.log(`[algdm] ${msg}`);
    if (!LOG_FILE)
        return;
    try {
        const out = Gio.File.new_for_path(LOG_FILE).append_to(Gio.FileCreateFlags.NONE, null);
        out.write_all(new TextEncoder().encode(`${msg}\n`), null);
        out.close(null);
    } catch {}
};

// GNOME's own symbolic icons (Adwaita), name → file: the lock screen runs in the user's session, whose
// icon theme draws the status glyphs at other sizes and insets than the login screen's (and the designer's)
let adwaita = null;
const adwaitaIcon = names => {
    if (!adwaita) {
        adwaita = new Map();
        const kids = f => {
            try {
                return [...f.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null)];
            } catch {
                return [];
            }
        };
        for (const dir of GLib.get_system_data_dirs()) {
            const root = Gio.File.new_for_path(GLib.build_filenamev([dir, 'icons', 'Adwaita', 'symbolic']));
            for (const ctx of kids(root).filter(i => i.get_file_type() === Gio.FileType.DIRECTORY)) {
                for (const i of kids(root.get_child(ctx.get_name()))) {
                    const name = i.get_name();
                    if (name.endsWith('.svg') && !adwaita.has(name.slice(0, -4)))
                        adwaita.set(name.slice(0, -4), root.get_child(ctx.get_name()).get_child(name).get_path());
                }
            }
        }
    }
    const hit = names.find(n => adwaita.has(n));
    return hit ? adwaita.get(hit) : null;
};

// null: no design applied yet (the installer writes no config) or switched off – GNOME's own screens stay
function loadConfig() {
    if (!GLib.file_test(CONFIG_PATH, GLib.FileTest.EXISTS))
        return null;
    let cfg;
    try {
        const [, bytes] = GLib.file_get_contents(CONFIG_PATH);
        cfg = {...DEFAULTS, ...JSON.parse(new TextDecoder().decode(bytes))};
        if (cfg.disabled === true)  // `algdm off`: GNOME's own screens until `algdm on`
            return null;
    } catch (e) {
        log(`cannot read the config (${CONFIG_PATH}): ${e.message} – using defaults`);
        cfg = {...DEFAULTS};
    }
    migrateLayoutKeys(cfg);
    migrateWeights(cfg);
    if (!THEMES[cfg.theme]) {
        log(`unknown layout: ${cfg.theme}, using river`);
        cfg.theme = 'river';
    }
    return cfg;
}

// Configs written before layouts were tied to designs: the 'sea' layout is now River's ('river');
// the retired 'campfire' layout is dropped (its values do not fit the river layout).
function migrateLayoutKeys(cfg) {
    const move = obj => {
        if (!obj || typeof obj !== 'object')
            return;
        if ('sea' in obj && !('river' in obj))
            obj.river = obj.sea;
        delete obj.sea;
        delete obj.campfire;
    };
    for (const o of [cfg, cfg.lock]) {
        move(o?.layout);
        move(o?.style);
    }
    if (cfg.theme === 'sea' || cfg.theme === 'campfire')
        cfg.theme = 'river';
}

// Configs written before 1.0.1 left out the font weights equal to the defaults of then (clock 600, name and
// arrow 700, the rest 400); the defaults are now 700. A missing weight of a font chosen in the config gets the
// old default back; one with no font chosen stays 700 (the old default font, Outfit, was bold). The designer
// now writes every weight, so this only touches old configs. As the designer's migrateWeights.
// whether GNOME shows a top bar button. The keyboard one: GNOME hides it with one input source (unless an
// IBus source has a menu), but its hide can be missed (the top bar re-shows containers, the labels are
// rebuilt hidden), so it also needs a shown layout label: never an empty frame
function indicatorShown(id, ind) {
    if (!ind.visible)
        return false;
    if (id !== 'keyboard')
        return true;
    return ind._container?.get_children().some(c => c.visible) ?? true;
}

const OLD_WEIGHTS = {clock: 600, date: 400, name: 700, placeholder: 400, actions: 400, label: 400, arrow: 700};
function migrateWeights(cfg) {
    for (const o of [cfg, cfg.lock]) {
        for (const S of Object.values(o?.style ?? {})) {
            if (!S || typeof S !== 'object')
                continue;
            const w = S.weights && typeof S.weights === 'object' ? S.weights : (S.weights = {});
            for (const [k, v] of Object.entries(OLD_WEIGHTS)) {
                const f = S.fonts?.[k];
                if (!(k in w) && typeof f === 'string' && f && f !== 'Outfit')
                    w[k] = v;
            }
        }
    }
}

// Lock screen layout: places the dialog's children where the theme wants them
const LockLayout = GObject.registerClass(
class AlgdmLockLayout extends Clutter.LayoutManager {
    _init(ext, dialog) {
        super._init();
        this._ext = ext;
        this._dialog = dialog;
    }

    vfunc_get_preferred_width(container, forHeight) {
        return this._dialog._stack.get_preferred_width(forHeight);
    }

    vfunc_get_preferred_height(container, forWidth) {
        return this._dialog._stack.get_preferred_height(forWidth);
    }

    vfunc_allocate(container, box) {
        const d = this._dialog, theme = this._ext._theme, K = this._ext._K ?? 1;
        // x, y in theme (K-scaled) coordinates; scaled: the actor itself is built at theme scale
        const at = (actor, x, y, w, h, scaled = false) => {
            const b = new Clutter.ActorBox();
            b.x1 = snap(x) / K;
            b.y1 = snap(y) / K;
            b.x2 = b.x1 + (scaled ? snap(w) : snap(w) / K);
            b.y2 = b.y1 + (scaled ? snap(h) : snap(h) / K);
            actor.allocate(b);
        };
        if (!theme) {
            for (const a of [d._stack, d._notificationsBox, d._otherUserButton])
                at(a, 0, 0, 0, 0);
            return;
        }
        const [width, height] = box.get_size();
        const r = theme.promptRect();
        if (d._stack.scale_x !== 1 / K)
            d._stack.set_scale(1 / K, 1 / K);
        at(d._stack, r.x, r.y, r.w, d._stack.get_preferred_height(r.w)[1], true);
        const n = theme.widgetRect();
        const [, nh] = d._notificationsBox.get_preferred_height(n.w / K);
        at(d._notificationsBox, n.x, n.y, Math.min(n.w, width * K - n.x), Math.max(0, Math.min(nh * K, height * K - n.y)));
        at(d._otherUserButton, -10000, -10000, 1, 1);
    }
});

export default class AlgdmExtension extends Extension {
    enable() {
        this._config = loadConfig();
        log(`enable (${Main.sessionMode.currentMode})${this._config ? '' : ' – no design applied or switched off, GNOME screens unchanged'}`);

        // user session: lock screen only
        if (!Main.sessionMode.isGreeter) {
            this._hookLock();
            return;
        }

        if (!this._config)
            return;
        this._lock = false;
        this._cfg = this._screenConfig(false);
        this._startBackground();
        this._showCover();
        if (this._cfg.hidePanel)
            this._hidePanel();

        // Test mode (no GDM, no screenShield): own instance
        if (GLib.getenv('ALGDM_SHOT') && !Main.screenShield) {
            this._testShield = new ScreenShield.ScreenShield();
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                this._testShield.showDialog();
                return GLib.SOURCE_REMOVE;
            });
        }

        // The dialog is created in parallel with extension loading: GNOME shows it on startup-prepared,
        // this handler runs right after GNOME's, so the theme is on it before its first frame
        // (the poll: test mode and a dialog made some other way)
        const tryAttach = () => {
            if (this._dialog)
                return true;
            const dialog = this._shield()?._dialog;
            if (!dialog)
                return false;
            try {
                this._attach(dialog);
            } catch (e) {
                logError(e, '[algdm] attach');
            }
            this._releaseCover();
            return true;
        };
        if (tryAttach())
            return;
        this._startupId = Main.layoutManager.connect('startup-prepared', () => tryAttach());
        this._waitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            if (!tryAttach())
                return GLib.SOURCE_CONTINUE;
            this._waitId = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    // Greeter start: GNOME's grey background and default login dialog must not show. A black layer
    // over the whole stage from enable on, with the video's first frame on it; it goes once the theme
    // is built on the same first frame
    _showCover() {
        this._cover = new St.Widget({style: 'background-color: black;', reactive: false});
        this._cover.add_constraint(new Clutter.BindConstraint({source: global.stage, coordinate: Clutter.BindCoordinate.SIZE}));
        global.stage.add_child(this._cover);
        for (const m of Main.layoutManager.monitors) {
            const pic = this._video?.posterActor?.();
            if (!pic)
                break;
            pic.set_position(m.x, m.y);
            pic.set_size(m.width, m.height);
            this._cover.add_child(pic);
        }
        // never longer than this (a stuck attach)
        this._coverId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
            this._coverId = 0;
            this._dropCover();
            return GLib.SOURCE_REMOVE;
        });
    }

    // after the theme's first painted frame (the same first frame under it as on the cover)
    _releaseCover() {
        if (!this._cover)
            return;
        const id = global.stage.connect('after-paint', () => {
            global.stage.disconnect(id);
            // one more frame: the one just painted is what the cover hid
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                this._dropCover();
                return GLib.SOURCE_REMOVE;
            });
        });
        global.stage.queue_redraw();
    }

    _dropCover() {
        if (this._coverId) {
            GLib.source_remove(this._coverId);
            this._coverId = 0;
        }
        this._cover?.destroy();
        this._cover = null;
    }

    _shield() {
        return Main.screenShield ?? this._testShield;
    }

    disable() {
        if (this._waitId) {
            GLib.source_remove(this._waitId);
            this._waitId = 0;
        }
        if (this._startupId) {
            Main.layoutManager.disconnect(this._startupId);
            this._startupId = 0;
        }
        this._dropCover();
        if (this._lockTestId) {
            GLib.source_remove(this._lockTestId);
            this._lockTestId = 0;
        }
        if (this._hookedShield) {
            delete this._hookedShield._ensureUnlockDialog;
            this._hookedShield = null;
        }
        this._detach();
        this._showPanel();
        this._stopBackground();
        this._unwatchBattery();
    }

    // per-screen config: login settings overridden by the "lock" branch
    _screenConfig(lock) {
        const c = this._config;
        return lock && c.lock && typeof c.lock === 'object' ? {...c, ...c.lock} : c;
    }

    // Eco mode (ecoImage set, video background): on battery the still image replaces the video
    _ecoActive() {
        const cfg = this._cfg;
        return cfg.background !== 'image' && typeof cfg.ecoImage === 'string' && cfg.ecoImage !== '' && this._onBattery();
    }

    _onBattery() {
        if (this._battery === undefined && GLib.getenv('ALGDM_ON_BATTERY'))  // test (algdm preview)
            this._battery = GLib.getenv('ALGDM_ON_BATTERY') === '1';
        if (this._battery === undefined) {
            try {
                const r = Gio.DBus.system.call_sync('org.freedesktop.UPower', '/org/freedesktop/UPower',
                    'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', ['org.freedesktop.UPower', 'OnBattery']),
                    null, Gio.DBusCallFlags.NONE, 1000, null);
                this._battery = !!r.deepUnpack()[0].deepUnpack();
            } catch (e) {
                log(`eco mode: no UPower (${e.message})`);
                this._battery = false;
            }
        }
        return this._battery;
    }

    // plugging in / unplugging swaps the background while the screen is up
    _watchBattery() {
        if (this._upowerSub)
            return;
        this._upowerSub = Gio.DBus.system.signal_subscribe('org.freedesktop.UPower', 'org.freedesktop.DBus.Properties',
            'PropertiesChanged', '/org/freedesktop/UPower', null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _n, params) => {
                const [, changed] = params.deepUnpack();
                if (!('OnBattery' in changed))
                    return;
                const was = this._ecoActive();
                this._battery = !!changed.OnBattery.deepUnpack();
                if (this._video && was !== this._ecoActive()) {
                    log(`eco mode: ${this._battery ? 'on battery' : 'on AC'}, switching the background`);
                    this._startBackground();
                    this._video.setContainers(this._bgContainers ?? []);
                }
            });
    }

    _unwatchBattery() {
        if (this._upowerSub)
            Gio.DBus.system.signal_unsubscribe(this._upowerSub);
        this._upowerSub = 0;
        this._battery = undefined;
    }

    // image or video; falls back to video if the image is missing
    _startBackground() {
        this._stopBackground();
        const cfg = this._cfg;
        this._watchBattery();
        if (this._ecoActive()) {
            this._video = new ImageBackground(cfg.ecoImage, log);
            if (!this._video.start())
                this._video = null;
            else
                log(`eco mode: on battery, image ${cfg.ecoImage} instead of the video`);
        }
        if (!this._video && cfg.background === 'image') {
            this._video = new ImageBackground(cfg.image, log);
            if (!this._video.start())
                this._video = null;
        }
        if (!this._video) {
            this._video = new VideoBackground(cfg.video, log);
            this._video.start();
        }
    }

    _stopBackground() {
        this._video?.destroy();
        this._video = null;
    }

    // ScreenShield creates the UnlockDialog on lock and destroys it on unlock: attach after creation.
    _hookLock() {
        const shield = Main.screenShield;
        if (!shield)
            return;
        const ext = this;
        const orig = shield._ensureUnlockDialog;
        shield._ensureUnlockDialog = function (...args) {
            const ok = orig.apply(this, args);
            if (ok && this._dialog && this._dialog !== ext._dialog) {
                try {
                    ext._attachLock(this._dialog);
                } catch (e) {
                    logError(e, '[algdm] lock attach');
                }
            }
            return ok;
        };
        this._hookedShield = shield;
        if (shield._dialog)
            shield._ensureUnlockDialog(shield._dialog.allowCancel ?? true);

        // Test (algdm preview --lock): lock after a few seconds
        if (GLib.getenv('ALGDM_LOCK')) {
            this._lockTestId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                shield.lock(false);
                // GNOME dims the screen on lock until user activity
                this._lockTestId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                    this._lockTestId = 0;
                    shield._longLightbox.lightOff();
                    shield._shortLightbox.lightOff();
                    return GLib.SOURCE_REMOVE;
                });
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    // Lock screen widgets (GNOME's media player and notification cards): the username font,
    // the card background, border (widgetLine, widgetBorder) and border radius from the design.
    // The box is laid out in logical px: 1080p px × s / K. widgetRadius is % of half the card's shorter
    // side (100 = round ends, as the other radii), so it follows each card's size.
    // Cards come and go: style each new one.
    _styleWidgets(dialog) {
        const nb = dialog._notificationsBox, box = nb?._notificationBox, th = this._theme;
        if (!box || !th)
            return;
        nb.set_style(`font-family: "${th.st.fonts.name}";`);
        // logical px on the device grid (the layer grid / K)
        const K = this._K ?? 1, lp = v => snap(v * th.s) / K;
        const b = th.L.widgetBorder ?? 0, bw = b > 0 ? Math.max(th.hair / K, lp(b)) : 0;
        const bg = `background-color: ${th.col('widgetBg')};` +
            ` border: 0; box-shadow: ${bw ? `inset 0 0 0 ${bw}px ${th.col('widgetLine')}` : 'none'};`;  // exact width (St rounds borders)
        const pct = th.L.widgetRadius ?? 25;
        const restyle = a => a.set_style(`${bg} border-radius: ${+(Math.min(a.width, a.height) / 2 * pct / 100).toFixed(2)}px;`);
        const style = a => {
            restyle(a);
            a.connectObject('notify::width', () => restyle(a), 'notify::height', () => restyle(a), this);
        };
        box.get_children().forEach(style);
        box.connectObject('child-added', (b, a) => style(a), this);
    }

    _unstyleWidgets(dialog) {
        const nb = dialog._notificationsBox, box = nb?._notificationBox;
        if (!box)
            return;
        box.disconnectObject(this);
        box.get_children().forEach(a => { a.disconnectObject(this); a.set_style(null); });
        nb.set_style(null);
    }

    _attachLock(dialog) {
        this._detach();
        // reload config on every lock so changes apply without re-login
        this._config = loadConfig();
        if (!this._config)
            return;
        this._lock = true;
        this._cfg = this._screenConfig(true);
        this._startBackground();
        if (this._cfg.hidePanel)
            this._hidePanel();

        this._dialog = dialog;
        this._group = Main.screenShield._lockDialogGroup;
        this._styleGroup();
        this._buildLayers();
        this._styleWidgets(dialog);

        this._hidden = [dialog._backgroundGroup];
        this._hidden.forEach(a => a.hide());
        dialog._swipeTracker.enabled = false;
        this._origLayout = dialog._stack.get_parent().layout_manager;
        dialog._stack.get_parent().layout_manager = new LockLayout(this, dialog);

        // Always show the password prompt: replace the clock page with a restarted auth
        dialog._showClock = () => {
            if (this._clockId)
                return;
            this._clockId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                this._clockId = 0;
                if (this._dialog === dialog)
                    dialog._ensureAuthPrompt();
                return GLib.SOURCE_REMOVE;
            });
        };
        dialog._ensureAuthPrompt = () => {
            Object.getPrototypeOf(dialog)._ensureAuthPrompt.call(dialog);
            if (dialog._authPrompt && dialog._authPrompt !== this._ap)
                this._bindPrompt(dialog._authPrompt);
        };
        // bring the panel back during the unlock slide, as GNOME does
        dialog.finish = onComplete => {
            this._showPanel();
            Object.getPrototypeOf(dialog).finish.call(dialog, onComplete);
        };
        dialog.connectObject('destroy', () => this._detach(true), this);
        this._watchFocus();

        dialog._showPrompt();
        dialog._adjustment.remove_transition('value');
        dialog._adjustment.value = 1;

        Main.layoutManager.connectObject('monitors-changed', () => this._rebuild(), this);
        dialog.queue_relayout();
        if (GLib.getenv('ALGDM_LOCK'))
            this._runTestHooks();
        log(`lock – theme: ${this._config.theme}, background: ${this._cfg.background === 'image' ? `image ${this._cfg.image}` : `video ${this._cfg.video}`}`);
    }

    _hidePanel() {
        const box = Main.layoutManager.panelBox;
        box.hide();
        this._panelId = box.connect('notify::visible', () => {
            if (box.visible)
                box.hide();
        });
    }

    _showPanel() {
        if (!this._panelId)
            return;
        const box = Main.layoutManager.panelBox;
        box.disconnect(this._panelId);
        this._panelId = 0;
        box.show();
    }

    _buildLayers() {
        const group = this._group;
        const monitors = Main.layoutManager.monitors;
        const primary = Main.layoutManager.primaryMonitor;

        // On fractional scales GNOME rasterizes text at ceil(scale) and downsamples, blurring glyphs.
        // Theme layers are built at K = scale / ceil(scale) and drawn at 1/K so glyphs land on the
        // device pixel grid. K = 1 on integer scales.
        const scale = global.display.get_monitor_scale(primary.index);
        const K = this._K = scale > 0 && Math.ceil(scale) !== scale ? scale / Math.ceil(scale) : 1;
        this._scale = scale > 0 ? scale : 1;
        const area = {x: primary.x, y: primary.y, width: primary.width * K, height: primary.height * K};

        // Background (below the dialog): per-monitor video container + decoration
        this._bg = new Clutter.Actor({name: 'algdm-bg'});
        const containers = monitors.map(m => {
            const c = new Clutter.Actor({
                x: m.x, y: m.y, width: m.width, height: m.height,
                clip_to_allocation: true,
            });
            this._bg.add_child(c);
            return c;
        });
        group.insert_child_at_index(this._bg, 0);

        this._decor = new St.Widget({
            x: primary.x, y: primary.y, width: area.width, height: area.height,
            scale_x: 1 / K, scale_y: 1 / K,
            opacity: 0,
        });
        this._bg.add_child(this._decor);

        // UI (above the dialog); only buttons are reactive
        this._ui = new St.Widget({
            name: 'algdm-ui',
            x: primary.x, y: primary.y, width: area.width, height: area.height,
            scale_x: 1 / K, scale_y: 1 / K,
            opacity: 0,
        });
        group.add_child(this._ui);

        this._theme = new THEMES[this._config.theme]({
            monitor: area,
            textScale: Math.ceil(scale) || 1,
            K,
            decor: this._decor,
            ui: this._ui,
            layout: this._cfg.layout,
            style: this._cfg.style,
            lock: this._lock,
            canSwitchUser: this._lock && !!this._dialog._otherUserButton?.visible,
            // GNOME's "Not listed?": only with a user list (not when disable-user-list is set)
            notListed: !this._lock && !this._dialog._disableUserList,
            restyleEntry: () => this._styleEntries(),
            actions: {
                cycleUser: (dir = 1) => this._lock || this._cycleUser(dir),
                selectUser: id => this._lock || this._selectUser(id),
                focusEntry: () => this._ap?._entry?.grab_key_focus(),
                sessions: () => this._lock ? [] : this._sessions(),
                selectSession: id => this._lock || this._selectSession(id),
                switchUser: () => this._lock && this._dialog._otherUserClicked(),
                notListed: () => this._lock || this._askUsername(),
                submit: () => this._submit(),
                restart: () => this._power('activateRestart'),
                powerOff: () => this._power('activatePowerOff'),
            },
        });
        this._theme.build();
        this._borrowIndicators();
        this._hookCalendar();

        this._bgContainers = containers;
        this._video?.setContainers(containers);

        for (const a of [this._decor, this._ui]) {
            const fade = () => a.ease({
                opacity: 255,
                duration: 1400,
                mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            });
            if (a.mapped)
                fade();
            else
                a.connectObject('notify::mapped', () => {
                    if (a.mapped) {
                        a.disconnectObject(this);
                        fade();
                    }
                }, this);
        }
    }

    // GNOME's top bar buttons (accessibility, keyboard layout, system menu / quick settings) live in the
    // hidden top bar: the enabled ones move into the theme layer while it exists. They stay GNOME's own
    // indicators (menus, state, visibility rules: the keyboard button shows only with two or more input
    // sources, the accessibility button only while a feature is on or "always show" is set). By default
    // they sit top right in GNOME's order and size; per button: own position, color, 0.5–2× size.
    // In gdm mode GNOME has no accessibility button in the top bar, so the panel is asked to create one.
    _borrowIndicators() {
        this._borrowed = [];
        const panel = Main.panel;
        if (!panel?.statusArea || !this._theme)
            return;
        const auto = [];
        for (const spec of this._theme.indicatorSpecs()) {
            let ind = panel.statusArea[spec.id];
            try {
                if (!ind && spec.id === 'a11y') {
                    ind = panel._ensureIndicator('a11y');
                    panel._onMenuSet?.(ind);
                }
            } catch (e) {
                log(`cannot create the ${spec.id} button: ${e.message}`);
            }
            if (!ind?.container)
                continue;
            const box = ind.container;
            box.get_parent()?.remove_child(box);
            this._ui.add_child(box);
            // the frame is on the container: show it only while GNOME shows the button (the keyboard
            // button hides with one input source, the accessibility one when its menu is off). The top bar
            // shows containers on its own (session mode change), so a show is checked too; the keyboard
            // button follows the input sources live (one added after Apply makes it appear)
            const syncShown = () => {
                const on = indicatorShown(spec.id, ind);
                if (box.visible !== on)
                    box.visible = on;
            };
            let syncId = 0;
            const syncLater = () => {
                // after GNOME's own handlers (they rebuild the labels, then show the current one)
                if (!syncId)
                    syncId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { syncId = 0; syncShown(); return GLib.SOURCE_REMOVE; });
            };
            syncShown();
            ind.connectObject('notify::visible', syncShown, this);
            box.connectObject('notify::visible', syncShown, this);
            if (spec.id === 'keyboard')
                getInputSourceManager().connectObject('sources-changed', syncLater, 'current-source-changed', syncLater,
                    'keymap-changed', syncLater, this);
            // GNOME sizes × Scale, in proportion to the screen like the rest of the design (themes.js sysUnit:
            // GNOME's own size on a 2160 px tall screen): the same picture on every resolution and display
            // scale, and the login and lock screens match; lengths on the device grid; icon sizes in whole
            // layer px (St rounds them)
            const D = this._theme.sysUnit();
            const u = v => snap(v * D), iu = v => Math.round(v * D);
            // box: padding, background, border (spec.padX/padY/border in GNOME px; hover: background + 17% white)
            const rgba = (hex, a) => `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${+a.toFixed(3)})`;
            const bgRest = rgba(spec.bg, spec.bgOpacity);
            const bgHover = spec.bgOpacity < 0.01 ? 'rgba(255,255,255,0.17)' : rgba(spec.bg, Math.min(1, spec.bgOpacity + 0.17));
            const bw = spec.border > 0 ? Math.max(this._theme.hair, u(spec.border)) : 0;
            // the frame goes on the container (St.Bin): the button itself (PanelMenu.ButtonBox) sizes
            // itself and ignores CSS padding, height and border
            // The border is an inset shadow: St rounds border widths to whole layer px (2 device px at 150 %),
            // a shadow's spread is exact, so 0.5 px steps show. It takes no room: the padding makes the room
            // a border would, so the outer size is the designer's (St's height is the content box's).
            // The side padding is the button's own (-natural-hpadding, which ButtonBox does add to its width), not
            // the container's: the button then fills the whole box and a click on the padding opens the menu too,
            // as in GNOME's top bar. Same outer size as a container padding: St rounds a CSS padding (13.5 → 14
            // at 150 %) but not this length, so it takes the padding St makes of the value.
            const stPadding = v => {
                const was = box.get_style();
                box.set_style(`padding: 0 ${v}px;`);
                const p = box.get_theme_node().get_padding(St.Side.LEFT);
                box.set_style(was);
                return p / (St.ThemeContext.get_for_stage(global.stage).scale_factor || 1);
            };
            const hpad = stPadding(u(spec.padX) + bw);
            const style = hover => `height: ${u(26 + 2 * spec.padY)}px; padding: 0; border-radius: ${u((13 + spec.padY) * (spec.radius ?? 100) / 100)}px; ` +
                `border: 0; box-shadow: ${bw ? `inset 0 0 0 ${bw}px ${spec.line}` : 'none'}; ` +
                `background-color: ${hover || ind.menu?.isOpen ? bgHover : bgRest};`;
            // every actor restyled here, with its own style, to restore exactly that on return.
            // Other extensions of the user's session restyle the top bar's actors and put their own style
            // back when the lock screen turns them off (Dash to Panel: tray icon size, button padding),
            // overwriting this one after the borrow: a foreign style becomes the one to restore, and
            // this one goes back on.
            // Such an extension can also build on this style: Dash to Panel keeps the style it finds as the
            // actor's own (_dtp_original_inline_style) and sets its own lines + that, so what it sets while
            // this one is on would bring this one's sizes back to the top bar (tiny icons after unlocking
            // on a small screen). Each of this one's styles in it is replaced by the style before the borrow.
            const styled = new Map(), want = new Map(), first = new Map(), mine = new Map();
            const unmix = (a, css) => {
                if (!css)
                    return css;
                for (const m of mine.get(a) ?? []) {
                    if (css.includes(m))
                        return css.replace(m, first.get(a) ?? '').trim() || null;
                }
                return css;
            };
            const setStyle = (a, css) => {
                if (!styled.has(a)) {
                    first.set(a, a.get_style());
                    styled.set(a, a.get_style());
                    mine.set(a, new Set());
                    a.connectObject('notify::style', () => {
                        const w = want.get(a);
                        if (w === undefined || a.get_style() === w)
                            return;
                        styled.set(a, unmix(a, a.get_style()));
                        a.set_style(w);
                    }, this);
                }
                want.set(a, css);
                mine.get(a).add(css);
                a.set_style(css);
            };
            // on return: the style to put back, and Dash to Panel's copy of the actor's own style
            const restore = () => styled.forEach((css, a) => {
                if (mine.get(a)?.has(a._dtp_original_inline_style))
                    a._dtp_original_inline_style = first.get(a);
                a.set_style(unmix(a, css));
            });
            setStyle(ind, `color: ${spec.color}; font-size: ${u(14.5)}px; font-weight: bold; box-shadow: none; ` +
                `-natural-hpadding: ${hpad}px; -minimum-hpadding: ${hpad}px; padding: 0; background-color: transparent;`);
            const restyle = () => setStyle(box, style(ind.hover));
            // Icons get GNOME's size here: outside the top bar its stylesheet does not reach them and an
            // St.Icon falls back to 48 px. The system menu fills its row asynchronously (network, sound,
            // battery… appear after the borrow, at random), so later children are watched and sized too.
            // Each icon also gets its optical size (iconOptical): GNOME's glyphs fill the 16 px grid unevenly,
            // so the same size makes the quick settings icons look smaller than the accessibility figure.
            // The system menu swaps its icons (volume level, network state…), so the size follows the icon.
            const watched = [];
            // Themed icons are swapped for GNOME's own file (adwaitaIcon), so the login and the lock screen
            // draw the same glyphs; the button's own icon is kept to name it and to put back on return.
            const own = new Map();  // St.Icon → [its themed icon, GNOME's file icon shown instead]
            const toGnome = a => {
                if (a.gicon && a.gicon === own.get(a)?.[1])
                    return;
                const path = a.gicon instanceof Gio.ThemedIcon ? adwaitaIcon(a.gicon.get_names()) : null;
                if (!path) {
                    own.delete(a);
                    return;
                }
                const file = new Gio.FileIcon({file: Gio.File.new_for_path(path)});
                own.set(a, [a.gicon, file]);
                a.gicon = file;
            };
            const iconName = i => {
                const g = own.get(i)?.[1] === i.gicon ? own.get(i)[0] : i.gicon;
                return g instanceof Gio.ThemedIcon ? g.get_names()[0] : i.icon_name || '';
            };
            // Every actor inside gets zero margin and padding: shell themes and extensions of the user's
            // session (the lock screen runs there) pad the status icons, which the designer cannot know,
            // so the button is exactly icons + gaps + its own padding, as drawn in the designer.
            // The gap (GNOME's #panel spacing does not reach here) goes only between children that show
            // something: extensions add their own indicators to the system menu, which may be shown but
            // empty, and BoxLayout spacing would leave a gap for each. The battery's own box stays tight.
            const bare = 'margin: 0; padding: 0;', gap = u(spec.gap);
            const gapBox = a => a instanceof St.BoxLayout && a.has_style_class_name('panel-status-indicators-box') &&
                !a.has_style_class_name('power-status');
            const lead = new Set();  // children with the gap before them
            const css = a => `${bare}${a instanceof St.Icon ? ` icon-size: ${iu(16 * iconOptical(iconName(a)))}px;` : ''}` +
                `${gapBox(a) ? ' spacing: 0;' : ''}${lead.has(a) ? ` margin-left: ${gap}px;` : ''}`;
            const apply = a => {
                if (a !== ind && a instanceof St.Widget)
                    setStyle(a, css(a));
            };
            const inked = a => a.visible && (a instanceof St.Icon ? Boolean(a.gicon || a.icon_name)
                : a instanceof St.Label ? Boolean(a.text) : a.get_children().some(inked));
            const regap = () => {
                for (const b of watched) {
                    if (!gapBox(b))
                        continue;
                    let first = true;
                    for (const c of b.get_children()) {
                        const on = !first && inked(c);
                        if (on !== lead.has(c)) {
                            on ? lead.add(c) : lead.delete(c);
                            apply(c);
                        }
                        first &&= !inked(c);
                    }
                }
            };
            let regapId = 0;
            const later = () => {
                regapId ||= GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    regapId = 0;
                    regap();
                    return GLib.SOURCE_REMOVE;
                });
            };
            const walk = a => {
                if (!watched.includes(a)) {
                    watched.push(a);
                    a.connectObject('child-added', (_a, c) => { walk(c); later(); }, 'child-removed', later,
                        'notify::visible', later, 'destroy', () => {
                            // an extension's indicator, destroyed when the extension turns off
                            watched.splice(watched.indexOf(a), 1);
                            styled.delete(a);
                            want.delete(a);
                            first.delete(a);
                            mine.delete(a);
                            lead.delete(a);
                            own.delete(a);
                        }, this);
                    if (a instanceof St.Icon)
                        a.connectObject('notify::icon-name', () => { toGnome(a); apply(a); later(); },
                            'notify::gicon', () => { toGnome(a); apply(a); later(); }, this);
                    else if (a instanceof St.Label)
                        a.connectObject('notify::text', later, this);
                }
                if (a instanceof St.Icon)
                    toGnome(a);
                apply(a);
                for (const c of a.get_children())
                    walk(c);
            };
            walk(ind);
            regap();
            restyle();
            ind.connectObject('notify::hover', restyle, this);
            ind.menu?.connectObject('open-state-changed', restyle, this);
            const stop = () => {
                if (syncId)
                    GLib.source_remove(syncId);
                syncId = 0;
                if (regapId)
                    GLib.source_remove(regapId);
                regapId = 0;
            };
            const entry = {ind, box, styled, own, watched, stop, restore, spec, edge: u(3) / spec.scale};
            if (spec.free) {
                const place = () => this._placeFreeIndicators();
                box.connectObject('notify::width', place, 'notify::height', place, 'notify::visible', place, this);
            } else {
                auto.push(entry);
                box.connectObject('notify::width', () => this._placeAutoIndicators(), 'notify::visible', () => this._placeAutoIndicators(), this);
            }
            this._borrowed.push(entry);
        }
        this._autoIndicators = auto;
        this._placeAutoIndicators();
        this._theme.gearBtn?.connectObject('notify::width', () => this._placeFreeIndicators(),
            'notify::height', () => this._placeFreeIndicators(), this);
        this._placeFreeIndicators();
        // a session mode change (e.g. entering the lock screen) rebuilds the top bar and takes them back
        // (the panel's handler is connected earlier, so this one runs after it)
        if (this._borrowed.length) {
            Main.sessionMode.connectObject('updated', () => {
                // leaving the lock screen (unlock slide): the buttons stay with the top bar, which the
                // re-enabled extensions (e.g. Dash to Panel) may rebuild right now
                if (!Main.sessionMode.isLocked && !Main.sessionMode.isGreeter)
                    return;
                for (const {box, ind, spec} of this._borrowed ?? []) {
                    if (box.get_parent() !== this._ui) {
                        box.get_parent()?.remove_child(box);
                        this._ui.add_child(box);
                    }
                    box.visible = indicatorShown(spec.id, ind);
                }
                this._placeAutoIndicators();
                this._placeFreeIndicators();
            }, this);
        }
        log(`top bar buttons (display scale ${this._scale ?? 1}): ${this._borrowed.map(b => `${b.spec.id}${b.spec.free ? ` @${b.spec.posX}%/${b.spec.posY}%` : ''}`).join(', ') || 'none'}`);
    }

    // A click on the clock or the date opens GNOME's calendar, as the date in the top bar does. The menu
    // stays the top bar's (its manager, grab, content); only its arrow points at the theme's clock.
    _hookCalendar() {
        // login screen only: GNOME has no calendar on the lock screen (its notifications and events are private)
        if (this._lock || Main.sessionMode.isLocked)
            return;
        const box = this._theme?.clockBox, menu = Main.panel?.statusArea?.dateMenu?.menu;
        if (!box || !menu?.open)
            return;
        box.reactive = true;
        const click = new Clutter.ClickGesture({recognize_on_press: true});
        click.connect('recognize', () => {
            if (menu.isOpen) {
                menu.close();
                return;
            }
            // open() points the arrow at sourceActor; put the top bar's own back right after
            const own = menu.sourceActor;
            menu.sourceActor = box;
            try {
                menu.open();
            } finally {
                menu.sourceActor = own;
            }
            this._calendarOpen = menu.isOpen;
        });
        box.add_action(click);
    }

    _closeCalendar() {
        if (this._calendarOpen)
            Main.panel?.statusArea?.dateMenu?.menu?.close({animate: false});
        this._calendarOpen = false;
    }

    // buttons without their own position: a right-aligned row at the top, as GNOME's top bar
    _placeAutoIndicators() {
        const row = this._autoIndicators ?? [];
        let x = this._theme?.W ?? 0;
        for (let i = row.length - 1; i >= 0; i--) {
            const {box, edge} = row[i];
            if (!box.visible)
                continue;
            const [, w] = box.get_preferred_width(-1);
            if (x === this._theme.W)
                x -= edge;
            x -= w;
            box.set_position(snap(x), snap(edge));
        }
    }

    // buttons with their own position: at their % position, kept apart (themes.js spreadButtons)
    _placeFreeIndicators() {
        const th = this._theme;
        if (!th)
            return;
        const items = [];
        for (const {box, spec} of this._borrowed ?? []) {
            if (!spec.free || !box.visible)
                continue;
            const [, w] = box.get_preferred_width(-1);
            const [, h] = box.get_preferred_height(-1);
            items.push({box, w, h, x: th.posX(spec.posX, w, spec.align), y: th.posY(spec.posY, h), anchor: spec.id === 'quickSettings'});
        }
        const gear = th.gearBtn;
        if (gear?.visible && gear.get_parent()) {
            const [x, y] = gear.get_position();
            const [, w] = gear.get_preferred_width(-1);
            const [, h] = gear.get_preferred_height(-1);
            items.push({x, y, w, h, fixed: true});
        }
        th.spreadButtons(items);
        for (const it of items)
            it.box?.set_position(it.x, it.y);
    }

    // give the buttons back to the top bar (before the theme layer is destroyed)
    _returnIndicators() {
        if (!this._borrowed?.length)
            return;
        let orphans = 0;
        for (const {ind, box, styled, own, watched, stop, restore} of this._borrowed) {
            stop();
            watched.forEach(a => a.disconnectObject(this));
            styled.forEach((_css, a) => a.disconnectObject(this));
            ind.disconnectObject(this);
            ind.menu?.disconnectObject(this);
            box.disconnectObject(this);
            box.show();  // GNOME keeps the container shown
            ind.menu?.close?.();
            if (Object.hasOwn(ind, '_syncMenuVisibility')) {
                delete ind._syncMenuVisibility;
                ind._syncMenuVisibility();
            }
            restore();
            own.forEach(([icon, file], a) => {
                if (a.gicon === file)
                    a.gicon = icon;
            });
            // only the ones still in the theme layer: after unlocking the top bar has already taken them
            // back (and e.g. Dash to Panel moved them into its own panel)
            if (box.get_parent() === this._ui) {
                this._ui.remove_child(box);
                orphans++;
            }
        }
        this._borrowed = [];
        this._autoIndicators = [];
        Main.sessionMode.disconnectObject(this);
        getInputSourceManager().disconnectObject(this);
        // rebuilding the whole top bar also pulls back what other extensions moved out of it
        // (Dash to Panel: date, app menu…), so only when a button really has no home
        if (!orphans)
            return;
        try {
            Main.panel._updatePanel();
        } catch (e) {
            log(`top bar restore: ${e.message}`);
        }
    }

    _destroyLayers() {
        this._hideSignIn();
        this._closeCalendar();
        this._returnIndicators();
        this._stopCursorSync();
        this._video?.setContainers([]);
        this._bgContainers = null;
        this._theme?.destroy();
        this._theme = null;
        this._decor?.disconnectObject(this);
        this._ui?.disconnectObject(this);
        this._ui?.destroy();
        this._ui = null;
        this._bg?.destroy();
        this._bg = null;
        this._decor = null;
    }

    _styleGroup() {
        this._group.add_style_class_name('algdm');
        this._group.set_style('background-color: #050810;');
        this._dialog.add_style_class_name('algdm');
        this._dialog.add_style_class_name(`algdm-${this._config.theme}`);
    }

    _attach(dialog) {
        this._dialog = dialog;
        this._group = this._shield()._lockDialogGroup;
        const ap = dialog._authPrompt;
        this._styleGroup();
        this._buildLayers();

        this._hidden = [dialog._logoBin, dialog._bottomButtonGroup];
        this._hidden.forEach(a => a?.hide());
        // The dialog animates its own opacity, so move it off-screen instead of hiding
        dialog._userSelectionBox.translation_x = -100000;

        dialog._getCenterActorAllocation = (box, actor) => {
            if (actor !== ap)
                return Object.getPrototypeOf(dialog)._getCenterActorAllocation.call(dialog, box, actor);
            // built at theme (K) size, scaled by 1/K (see _buildLayers)
            const r = this._theme.promptRect(), K = this._K ?? 1;
            if (ap.scale_x !== 1 / K)
                ap.set_scale(1 / K, 1 / K);
            const [, natH] = ap.get_preferred_height(r.w);
            const b = new Clutter.ActorBox();
            b.x1 = snap(r.x) / K;
            b.y1 = snap(r.y) / K;
            b.x2 = b.x1 + snap(r.w);
            b.y2 = b.y1 + snap(natH);
            return b;
        };
        // GNOME 51+ re-aligns the centered box vertically (getYAlignmentOffset): keep the theme's place
        if (Object.getPrototypeOf(dialog)._getAuthPromptAllocation)
            dialog._getAuthPromptAllocation = box => dialog._getCenterActorAllocation(box, ap);
        // GNOME 51.0: the auth prompt is placed by _getFixedTopActorAllocation (centered, near the top)
        if (Object.getPrototypeOf(dialog)._getFixedTopActorAllocation) {
            dialog._getFixedTopActorAllocation = (box, actor) => actor === ap
                ? dialog._getCenterActorAllocation(box, ap)
                : Object.getPrototypeOf(dialog)._getFixedTopActorAllocation.call(dialog, box, actor);
        }

        this._bindPrompt(ap);
        this._watchFocus();

        // Auto-select a user instead of showing the user list
        dialog._showUserList = () => {
            Object.getPrototypeOf(dialog)._showUserList.call(dialog);
            this._autoSelectUser();
        };
        if (dialog._userSelectionBox.visible)
            this._autoSelectUser();

        const smb = dialog._sessionMenuButton;
        if (smb) {
            smb.setActiveSession = id => {
                Object.getPrototypeOf(smb).setActiveSession.call(smb, id);
                this._updateSessionName();
            };
        }
        // GNOME 51+: the sessions are a section of the login options menu
        dialog._authMenuButton?.connectObject('active-item-changed', () => this._updateSessionName(), this);
        this._updateSessionName();

        Main.layoutManager.connectObject('monitors-changed', () => this._rebuild(), this);

        dialog.queue_relayout();
        this._runTestHooks();
        log(`theme: ${this._config.theme}, background: ${this._cfg.background === 'image' ? `image ${this._cfg.image}` : `video ${this._cfg.video}`}`);
    }

    // monitor change: rebuild theme at new size and restyle the prompt
    _rebuild() {
        this._destroyLayers();
        this._buildLayers();
        if (this._ap)
            this._bindPrompt(this._ap);
        this._dialog.queue_relayout();
    }

    // Style an AuthPrompt for the theme (lock screen: re-run for each new prompt)
    _bindPrompt(ap) {
        this._unbindPrompt();
        this._ap = ap;
        this._apHidden = [ap._userWell, ap._defaultButtonWell];
        this._apHidden.forEach(a => a?.hide());
        ap.connectObject('destroy', () => {
            if (this._ap === ap)
                this._unbindPrompt(true);
        }, this);
        ap.connectObject('notify::verification-status', () => this._syncSignIn(), this);
        // GNOME 50: the status is a plain field without notify: watched through an accessor
        const vs = Object.getOwnPropertyDescriptor(ap, 'verificationStatus');
        if (vs && 'value' in vs) {
            let value = vs.value;
            Object.defineProperty(ap, 'verificationStatus', {
                configurable: true, enumerable: true,
                get: () => value,
                set: v => {
                    const was = value;
                    value = v;
                    if (v !== was && this._ap === ap)
                        this._syncSignIn();
                },
            });
        }

        // AuthPrompt inner layout (on lock the parent _stack is scaled)
        if (!this._lock)
            ap.set_scale(1 / (this._K ?? 1), 1 / (this._K ?? 1));
        const w = snap(this._theme.promptRect().w);
        const boxStyle = `width: ${w}px; spacing: 0; padding: 0; margin: 0;`;
        ap.set_style(boxStyle);
        ap._inputWell.set_style(boxStyle);
        ap._mainBox.set_style('spacing: 0;');
        ap.cancelButton.set_style('width: 0; min-width: 0; padding: 0; margin: 0;');
        ap.cancelButton.opacity = 0;
        // GNOME 51+: the entry sits in an area with a left margin (room for the cancel button), as tall as the row
        const area = this._entryArea();
        if (area) {
            area.set_style('margin: 0; padding: 0;');
            this._areaYAlign ??= area.y_align;
            area.y_align = Clutter.ActorAlign.START;
        }
        for (const child of ap._inputWell.get_children()) {
            if (child instanceof St.Label && child !== ap._message && !child.text)
                child.set_height(0);  // caps-lock placeholder
        }
        ap._capsLockWarningLabel?.set_style(`${this._theme.messageStyle()} color: #e0af68;`);
        ap._message.set_style(this._theme.messageStyle());
        ap._message.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        ap._message.clutter_text.line_wrap = false;
        ap._message.x_align = this._theme.actorAlign(this._theme.messageAlign());

        this._entries = [ap._passwordEntry, ap._textEntry];
        ap._passwordEntry.clutter_text.password_char = this._theme.passwordChar.codePointAt(0);
        this._styleEntries();
        for (const entry of this._entries) {
            const ct = entry.clutter_text;
            ct.connectObject(
                'text-changed', () => this._onText(),
                'key-focus-in', () => this._onFocus(),
                'key-focus-out', () => this._onFocus(),
                'key-press-event', (_a, ev) => this._onKey(ev),
                this);
            entry.connectObject(
                'notify::reactive', () => this._queueFocus(),
                'notify::visible', () => this._queueFocus(),
                this);
        }
        ap.connectObject('notify::mapped', () => this._queueFocus(), this);
        // the show-password icon: on/off (lockdown setting), and revealing changes the text's width;
        // hiding again puts back St's own password character
        ap._passwordEntry.connectObject(
            'notify::show-peek-icon', () => this._centerEntry(),
            'notify::password-visible', () => {
                const pe = ap._passwordEntry;
                if (!pe.password_visible)
                    pe.clutter_text.password_char = this._theme.passwordChar.codePointAt(0);
                this._centerEntry();
                this._updateCursorSync();
            }, this);

        ap.setQuestion = question => {
            Object.getPrototypeOf(ap).setQuestion.call(ap, question);
            this._applyHint(question);
        };
        this._applyHint(null);

        ap.setUser = user => {
            Object.getPrototypeOf(ap).setUser.call(ap, user);
            ap._userWell.hide();
            if (user)
                this._setThemeUser(user);
            else if (!this._lock)
                this._theme?.setUserName(null, null);
        };
        this._syncTheme();
    }

    // Signed in: a spinner in the show-password icon's place while the session starts (GNOME's own spins
    // in the hidden button well, also during checking; this one only after success). GNOME fades the
    // prompt out, so the field stays as a clone in the theme layer, with the spinner over the icon's place.
    _syncSignIn() {
        const ap = this._ap;
        if (ap?.verificationStatus !== AuthPromptStatus.VERIFICATION_SUCCEEDED) {
            this._hideSignIn();
            return;
        }
        if (this._signIn || !this._ui || !this._theme || !ap._entry?.mapped)
            return;
        const ui = this._ui, entry = ap._entry;
        // a stage rect in theme-layer coordinates
        const rect = a => {
            const r = a.get_transformed_extents();
            const [, x1, y1] = ui.transform_stage_point(r.origin.x, r.origin.y);
            const [, x2, y2] = ui.transform_stage_point(r.origin.x + r.size.width, r.origin.y + r.size.height);
            return {x: x1, y: y1, w: x2 - x1, h: y2 - y1};
        };
        const er = rect(entry);
        const peek = entry === ap._passwordEntry ? entry.get_secondary_icon?.() : null;
        let sr;
        if (peek?.visible && peek.mapped) {
            sr = rect(peek);
        } else {
            const {size, inset} = this._theme.peekBox();
            sr = {x: er.x + er.w - inset - size, y: er.y + (er.h - size) / 2, w: size, h: size};
        }
        const field = new Clutter.Clone({source: entry, x: er.x, y: er.y, width: er.w, height: er.h});
        let spinner;
        const color = this._theme.col('password');
        if (St.SpinnerContent) {
            spinner = new St.Widget({style: `color: ${color};`});
            spinner.set_content(new St.SpinnerContent());
        } else {
            spinner = new Animation.Spinner(16);
            spinner.set_style(`color: ${color};`);
            spinner.play();
            spinner.connect('notify::mapped', () => spinner.set_size(snap(sr.w), snap(sr.w)));
        }
        spinner.set_position(snap(sr.x), snap(sr.y + (sr.h - sr.w) / 2));
        spinner.set_size(snap(sr.w), snap(sr.w));
        if (peek)
            peek.opacity = 0;
        ui.add_child(field);
        ui.add_child(spinner);
        this._signIn = {field, spinner, peek};
    }

    _hideSignIn() {
        const s = this._signIn;
        if (!s)
            return;
        this._signIn = null;
        if (s.peek)
            s.peek.opacity = 255;
        s.field.destroy();
        s.spinner.destroy();
    }

    // destroyed: the AuthPrompt is gone, only drop references
    _unbindPrompt(destroyed = false) {
        const ap = this._ap;
        if (!ap)
            return;
        if (destroyed && this._signIn)
            this._signIn.peek = null;
        this._hideSignIn();
        this._stopCursorSync();
        ap.disconnectObject(this);
        if (Object.getOwnPropertyDescriptor(ap, 'verificationStatus')?.get) {
            const v = ap.verificationStatus;
            delete ap.verificationStatus;
            ap.verificationStatus = v;
        }
        if (!destroyed) {
            for (const entry of this._entries ?? []) {
                entry.disconnectObject(this);
                entry.clutter_text.disconnectObject(this);
                entry.clutter_text.translation_y = 0;
                entry.set_style(null);
                entry.width = entry.height = -1;
            }
            ap._passwordEntry.get_secondary_icon?.()?.set_style(null);
            const area = this._entryArea();
            if (area && this._areaYAlign !== undefined)
                area.y_align = this._areaYAlign;
            this._areaYAlign = undefined;
            delete ap.setQuestion;
            delete ap.setUser;
            for (const a of [ap, ap._inputWell, ap._mainBox, ap.cancelButton, this._entryArea(), ap._message, ap._capsLockWarningLabel])
                a?.set_style(null);
            ap.cancelButton.opacity = 255;
            ap._passwordEntry.clutter_text.password_char = 0x25cf;
            ap._message.x_align = Clutter.ActorAlign.CENTER;
            ap.set_scale(1, 1);
            this._apHidden?.forEach(a => a?.show());
        }
        this._apHidden = null;
        this._entries = null;
        this._ap = null;
    }

    // destroyed: the lock dialog was destroyed (unlock); only tear down our layers
    _detach(destroyed = false) {
        const dialog = this._dialog;
        if (!dialog)
            return;
        if (this._clockId) {
            GLib.source_remove(this._clockId);
            this._clockId = 0;
        }
        Main.layoutManager.disconnectObject(this);
        global.stage.disconnectObject(this);
        if (this._focusId) {
            GLib.source_remove(this._focusId);
            this._focusId = 0;
        }
        dialog.disconnectObject(this);
        dialog._userList?.disconnectObject(this);
        this._unbindPrompt(destroyed);

        if (!destroyed) {
            if (this._lock) {
                delete dialog._showClock;
                delete dialog._ensureAuthPrompt;
                delete dialog.finish;
                dialog._swipeTracker.enabled = true;
                if (this._origLayout)
                    dialog._stack.get_parent().layout_manager = this._origLayout;
                this._unstyleWidgets(dialog);
                dialog._stack.set_scale(1, 1);
            } else {
                delete dialog._getCenterActorAllocation;
                delete dialog._getAuthPromptAllocation;
                delete dialog._getFixedTopActorAllocation;
                delete dialog._showUserList;
                if (dialog._sessionMenuButton)
                    delete dialog._sessionMenuButton.setActiveSession;
                dialog._authMenuButton?.disconnectObject(this);
                dialog._userSelectionBox.translation_x = 0;
            }
            this._hidden?.forEach(a => a?.show());
            dialog.remove_style_class_name('algdm');
            dialog.remove_style_class_name(`algdm-${this._config.theme}`);
            dialog.queue_relayout();
        }
        this._hidden = null;
        this._origLayout = null;

        this._destroyLayers();
        this._group.remove_style_class_name('algdm');
        this._group.set_style(null);

        // lock-only background and panel hiding
        if (this._lock) {
            this._stopBackground();
            this._showPanel();
        }
        this._dialog = null;
        this._group = null;
    }

    // the entry's wrapper in the prompt row (GNOME 51+), if any
    _entryArea() {
        const ap = this._ap;
        return ap?._entryArea ?? ap?._mainBox?.get_children().find(a => a.has_style_class_name?.('login-dialog-prompt-entry-area'));
    }

    _styleEntries() {
        if (!this._theme)
            return;
        const w = snap(this._theme.promptRect().w);  // fixed: the hint's width must not widen the field
        const pwEntry = this._ap?._passwordEntry;
        pwEntry?.get_secondary_icon?.()?.set_style(this._theme.peekStyle());
        for (const entry of this._entries ?? []) {
            entry.set_style(this._theme.entryStyle(entry === pwEntry && !!this._theme.peek));
            entry.width = w;
            entry.height = snap(this._theme.entryH);  // GNOME 51+ stretches it to the prompt row
        }
        // typed password characters: vertical offset (the cursor is placed without it, so it stays)
        if (this._ap?._passwordEntry)
            this._ap._passwordEntry.clutter_text.translation_y = this._theme.pwOffset();
    }

    _applyHint(question) {
        const ap = this._ap;
        const entry = ap._entry;
        const hint = this._theme.hint();
        if (entry === ap._passwordEntry || !question)
            entry.hint_text = hint.text;
        entry.hint_actor?.set_style(hint.style);
        if (entry.hint_actor instanceof St.Label)
            entry.hint_actor.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._centerEntry();
    }

    // centered user row: keep the text (or placeholder) in the middle of the field
    _centerEntry() {
        const entry = this._ap?._entry;
        if (!entry || !this._theme)
            return;
        const ct = entry.clutter_text;
        // GNOME's show-password icon: shown on the password entry unless locked down; its room is the
        // minimum right padding
        const peek = entry === this._ap._passwordEntry && !!entry.show_peek_icon;
        const peekChanged = peek !== !!this._theme.peek;
        this._theme.peek = peek;
        // the hint's text, not its label (GNOME 51+ pads the label)
        // the style first: until the greeter maps the prompt, the texts measure in the default font
        entry.ensure_style();
        entry.hint_actor?.ensure_style?.();
        const hint = entry.hint_actor instanceof St.Label ? entry.hint_actor.clutter_text : entry.hint_actor;
        const w = ct.text.length ? ct.get_preferred_width(-1)[1] : hint?.get_preferred_width(-1)[1] ?? 0;
        if (this._theme.centerEntry(w, ct.text.length > 0) || peekChanged)
            this._styleEntries();
    }

    _syncTheme() {
        if (!this._theme || !this._ap)
            return;
        const ap = this._ap;
        if (this._dialog._user)
            this._setThemeUser(this._dialog._user);
        this._updateSessionName();
        this._onFocus();
        this._onText();
        this._applyHint(null);
        ap._passwordEntry.clutter_text.password_char = this._theme.passwordChar.codePointAt(0);
    }

    // Keep key focus on the password entry: GNOME focuses the dialog on modal open and the user list
    // on the login screen, and keystrokes are then lost.
    _watchFocus() {
        global.stage.connectObject('notify::key-focus', () => this._queueFocus(), this);
        this._queueFocus();
    }

    _queueFocus() {
        if (this._focusId || !this._dialog)
            return;
        this._focusId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._focusId = 0;
            this._focusEntry();
            return GLib.SOURCE_REMOVE;
        });
    }

    _focusEntry() {
        const ap = this._ap;
        const entry = ap?._entry;
        if (!entry || !ap.mapped || !entry.visible || !entry.reactive)
            return;
        const focus = global.stage.key_focus;
        // only reclaim stray focus (not menus or buttons)
        const stray = !focus || focus === global.stage ||
            focus.contains(ap) ||
            this._dialog._userSelectionBox?.contains(focus);
        if (stray || (ap.contains(focus) && focus !== entry && !entry.contains(focus) && !ap._authList?.contains(focus)))
            entry.grab_key_focus();
    }

    _onText() {
        if (!this._ap)
            return;
        const len = this._ap._entry.clutter_text.text.length;
        this._theme?.onText(len);
        this._centerEntry();
        this._updateCursorSync();
    }

    _onFocus() {
        const focused = (this._entries ?? []).some(e => e.clutter_text.has_key_focus());
        this._theme?.onFocus(focused);
        this._updateCursorSync();
    }

    // The theme's cursor glyph follows the text end (including GDM's wiggle)
    _updateCursorSync() {
        const need = this._theme?.cursor?.visible;
        if (need && !this._laterId) {
            const laters = global.compositor.get_laters();
            this._laterId = laters.add(Meta.LaterType.BEFORE_REDRAW, () => {
                this._syncCursor();
                return GLib.SOURCE_CONTINUE;
            });
            this._syncCursor();
        } else if (!need) {
            this._stopCursorSync();
        }
    }

    _stopCursorSync() {
        if (this._laterId) {
            global.compositor.get_laters().remove(this._laterId);
            this._laterId = 0;
        }
    }

    _syncCursor() {
        const theme = this._theme;
        const ap = this._ap;
        if (!theme?.cursor || !this._ui || !ap)
            return;
        if (!ap.mapped || ap.opacity === 0) {
            theme.cursor.translation_x = -100000;
            return;
        }
        const ct = ap._entry.clutter_text;
        const [, x, y, lineH] = ct.position_to_coords(ct.text.length);
        // without the characters' vertical offset (pwOffset): the cursor keeps its place
        const p = ct.apply_transform_to_point(new Graphene.Point3D({x, y: y - ct.translation_y, z: 0}));
        const [ok, lx, ly] = this._ui.transform_stage_point(p.x, p.y);
        if (!ok)
            return;
        theme.cursor.translation_x = 0;
        theme.placeCursor(lx, ly, lineH);
    }

    _setThemeUser(user) {
        this._theme?.setUserName(user.get_real_name() || user.get_user_name(), user.get_icon_file?.() ?? null);
        if (!this._lock && this._dialog?._userList)
            this._theme?.setUsers(this._sortedUserItems().map(({user: u}) => ({id: u.get_user_name(),
                name: u.get_real_name() || u.get_user_name(), icon: u.get_icon_file?.() ?? null})), user.get_user_name());
    }

    // login screen, a user selected: Up / Down switch to the previous / next user (the password entry has no use for them)
    _onKey(ev) {
        const sym = ev.get_key_symbol();
        if (this._lock || !this._dialog?._user || (sym !== Clutter.KEY_Up && sym !== Clutter.KEY_Down))
            return Clutter.EVENT_PROPAGATE;
        this._cycleUser(sym === Clutter.KEY_Up ? -1 : 1);
        return Clutter.EVENT_STOP;
    }

    _sortedUserItems() {
        const items = [...this._dialog._userList._items.values()];
        items.sort((a, b) => (b.user.login_time ?? 0) - (a.user.login_time ?? 0));
        return items;
    }

    _autoSelectUser() {
        const dialog = this._dialog;
        const list = dialog._userList;
        if (list.numItems() === 0) {
            // The list loads asynchronously; wait for the first item
            list.disconnectObject(this);
            list.connectObject('item-added', () => {
                list.disconnectObject(this);
                GLib.idle_add_once(GLib.PRIORITY_DEFAULT, () => {
                    if (this._dialog && this._dialog._userSelectionBox.visible)
                        this._autoSelectUser();
                });
            }, this);
            return;
        }
        const items = this._sortedUserItems();
        const item = items.find(i => i.user.get_user_name() === this._preferredUser) ?? items[0];
        this._setThemeUser(item.user);
        if (this._testShield) {
            // Test: no PAM without GDM, show the prompt without auth
            dialog._user = item.user;
            this._ap.setUser(item.user);
            this._showTestPrompt();
            return;
        }
        dialog._onUserListActivated(item);
    }

    // "Not listed?": GNOME's own flow (username question, then PAM); Escape / the name goes back to the list
    _askUsername() {
        const dialog = this._dialog, ap = this._ap;
        if (!dialog?._hideUserListAskForUsernameAndBeginVerification || this._testShield)
            return;
        // runs before GNOME's 'next' handler, which clears the answer
        const id = ap.connect('next', () => {
            ap.disconnect(id);
            const answer = ap.getAnswer?.();
            if (answer)
                this._theme?.setUserName(answer, null);
        });
        dialog._hideUserListAskForUsernameAndBeginVerification();
    }

    _cycleUser(dir = 1) {
        const items = this._sortedUserItems();
        if (items.length < 2)
            return;
        const cur = this._dialog._user?.get_user_name();
        const idx = items.findIndex(i => i.user.get_user_name() === cur);
        this._selectUser(items[(idx + dir + items.length) % items.length].user.get_user_name());
    }

    // back to the user list, which picks this user (_autoSelectUser)
    _selectUser(id) {
        if (id === this._dialog._user?.get_user_name())
            return;
        this._preferredUser = id;
        this._ap.cancel();
    }

    _updateSessionName() {
        if (!this._theme)
            return;
        this._theme.setSessionName(this._sessions().find(x => x.active)?.name ?? '');
    }

    // GNOME 51+: the login options menu's session section name (the last section)
    _sessionSection() {
        const order = this._dialog?._authMenuButton?.sectionOrder ?? [];
        const name = GLib.dgettext('gnome-shell', 'Session Type');
        return order.includes(name) ? name : order.at(-1);
    }

    // GDM's session list (the gear menu): [{id, name, active}]
    _sessions() {
        const smb = this._dialog?._sessionMenuButton, amb = this._dialog?._authMenuButton;
        if (smb)
            return [...smb._items].map(([id, item]) => ({id, name: item.label?.text ?? id, active: id === smb._activeSessionId}));
        if (!amb?.getItems)
            return [];
        const sectionName = this._sessionSection(), active = amb.getActiveItem({sectionName});
        return amb.getItems({sectionName}).map(it => ({id: it.id, name: it.name ?? it.id, active: it.id === active?.id}));
    }

    _selectSession(id) {
        const smb = this._dialog._sessionMenuButton, amb = this._dialog._authMenuButton;
        if (smb) {
            if (!smb._items.has(id))
                return;
            smb.setActiveSession(id);
            smb.emit('session-activated', id);
        } else if (amb?.setActiveItem) {
            // GNOME selects the session in GDM on 'active-item-changed'
            amb.setActiveItem({sectionName: this._sessionSection(), id});
        }
    }

    _submit() {
        const entry = this._ap._entry;
        if (entry.reactive && entry.clutter_text.text.length > 0)
            entry.clutter_text.emit('activate');
    }

    _power(action) {
        try {
            SystemActions.getDefault()[action]();
        } catch (e) {
            log(`${action}: ${e.message}`);
        }
    }

    // Development only (algdm preview): screenshot and sample text.
    _showTestPrompt() {
        this._dialog._showPrompt();
        const ap = this._ap, legacy = !!ap._updateEntry;  // GNOME 51 dropped _updateEntry, takes {sensitive}
        ap._updateEntry?.(true);
        ap.setQuestion('Password');
        ap.updateSensitivity(legacy ? true : {sensitive: true});
    }

    // Development only (algdm preview): every visible text and icon of the theme layer with its box on
    // screen (logical px, as the designer's stage), for comparing with the designer (`rect` log lines)
    _dumpRects() {
        if (!this._ui)
            return;
        const out = (name, vals) => log(`rect ${JSON.stringify(name)} ${vals.map(v => +v.toFixed(1)).join(' ')}`);
        const box = (name, a) => {
            const r = a.get_transformed_extents();
            out(name, [r.origin.x, r.origin.y, r.size.width, r.size.height]);
        };
        // text: the laid-out text's advance box and first baseline (not the widget, which carries padding)
        const text = (name, ct) => {
            // the layout is in the text's resource scale (ceil of the monitor scale)
            const r = ct.get_transformed_extents(), k = (ct.width ? r.size.width / ct.width : 1) / (ct.get_resource_scale?.() || 1);
            const lay = ct.get_layout(), [, lg] = lay.get_pixel_extents();
            out(name, [r.origin.x + lg.x * k, r.origin.y + lg.y * k, lg.width * k, lg.height * k, r.origin.y + lay.get_baseline() / Pango.SCALE * k]);
            out(`ct:${name}`, [r.origin.x, r.origin.y, r.size.width, r.size.height]);
        };
        const frames = new Map((this._borrowed ?? []).map(b => [b.box, b.spec.id]));
        const walk = a => {
            if (!a.visible)
                return;
            if (frames.has(a))
                box(`frame:${frames.get(a)}`, a);
            if (a instanceof St.Label && a.text)
                text(a.text, a.clutter_text);
            else if (a instanceof St.Icon)
                box(`icon:${a.icon_name || a.gicon?.get_names?.()[0] || ''}`, a);
            a.get_children().forEach(walk);
        };
        walk(this._ui);
        // the GNOME prompt: the field and its row siblings
        const ap = this._ap;
        if (ap) {
            box('prompt', ap);
            ap._mainBox?.get_children().filter(a => a.visible)
                .forEach((a, i) => box(`prompt:${i}:${a.constructor.name}${a === ap._entry ? ':entry' : ''}`, a));
            const peek = ap._passwordEntry?.get_secondary_icon?.();
            if (peek?.visible)
                box('peek', peek);
            const ct = ap._entry.clutter_text, hint = ap._entry.hint_actor;
            if (ct.text)
                text(`entry:${ct.text}`, ct);
            else if (hint?.visible && hint instanceof St.Label)
                text(`hint:${hint.text}`, hint.clutter_text);
        }
    }

    _runTestHooks() {
        const text = GLib.getenv('ALGDM_TEXT');
        const shot = GLib.getenv('ALGDM_SHOT');
        if (text) {
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
                if (this._ap) {
                    this._showTestPrompt();
                    this._ap._entry.grab_key_focus();
                    this._ap._entry.clutter_text.text = text;
                    const msg = GLib.getenv('ALGDM_MSG');
                    if (msg) {
                        this._ap._message.text = msg;
                        this._ap._message.opacity = 255;
                    }
                }
                return GLib.SOURCE_REMOVE;
            });
        }
        if (shot) {
            const delay = parseInt(GLib.getenv('ALGDM_SHOT_DELAY') || '7');
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, delay, () => {
                this._dumpRects();
                const file = Gio.File.new_for_path(shot);
                const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
                const shooter = new Shell.Screenshot();
                shooter.screenshot(false, stream, (o, res) => {
                    try {
                        o.screenshot_finish(res);
                        log(`screenshot: ${shot}`);
                    } catch (e) {
                        log(`screenshot error: ${e.message}`);
                    }
                    stream.close(null);
                });
                return GLib.SOURCE_REMOVE;
            });
        }
    }
}

