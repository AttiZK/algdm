// Background video: mpv runs as a separate Wayland client in the greeter compositor; its window is
// removed from window_group (transparent, bottom of the stage) and drawn per monitor via Clutter.Clone.
// HDR handling (config.videoHdr):
//   auto        - all monitors in HDR (bt2100) and HDR video (PQ/HLG): HDR output, tone-mapped to hdrPeak;
//                 otherwise mpv maps to SDR (sRGB). SDR video on HDR monitors: sent as SDR.
//   sdr         - always SDR output (HDR video tone-mapped)
//   passthrough - no intervention (mpv passes HDR through)

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const MAX_RESPAWNS = 3;
const COLOR_MODE_BT2100 = 1;  // org.gnome.Mutter.DisplayConfig monitor 'color-mode'
const HDR_TRC = ['smpte2084', 'arib-std-b67'];
const HDR_SCRIPT = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'hdr-peak.lua']);

export class VideoBackground {
    constructor(path, log, opts = {}) {
        this._path = path;
        this._log = log;
        this._hdrMode = ['auto', 'sdr', 'passthrough'].includes(opts.hdr) ? opts.hdr : 'auto';
        this._hdrPeak = Math.min(10000, Math.max(400, parseInt(opts.hdrPeak) || 400));
        this._toneMapping = opts.toneMapping || 'auto';
        this._colorArgs = null;
        this._restarting = false;
        this._cancellable = new Gio.Cancellable();
        this._proc = null;
        this._pid = 0;
        this._window = null;
        this._actor = null;
        this._clones = [];
        this._containers = [];
        this._respawns = 0;
        this._destroyed = false;
        this._mapId = global.window_manager.connect('map', (_wm, actor) => this._onMap(actor));
        // HDR toggle or monitor change: restart mpv if a different color setup is needed
        Main.layoutManager.connectObject('monitors-changed', () => this._recheckColor(), this);
    }

    // True if every monitor is in HDR (bt2100) mode. Assumes SDR on error.
    async _outputIsHdr() {
        try {
            const reply = await Gio.DBus.session.call(
                'org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig',
                'org.gnome.Mutter.DisplayConfig', 'GetCurrentState',
                null, null, Gio.DBusCallFlags.NONE, 3000, this._cancellable);
            const [, monitors] = reply.recursiveUnpack();
            return monitors.length > 0 &&
                monitors.every(m => m[2]?.['color-mode'] === COLOR_MODE_BT2100);
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                this._log(`could not query the monitor color mode (${e.message}) – SDR`);
            return false;
        }
    }

    // Video transfer function (ffprobe). null: unknown.
    async _videoTrc() {
        if (!GLib.find_program_in_path('ffprobe'))
            return null;
        try {
            const proc = Gio.Subprocess.new([
                'ffprobe', '-v', 'error', '-select_streams', 'v:0',
                '-show_entries', 'stream=color_transfer', '-of', 'default=nw=1:nk=1', this._path,
            ], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            const [stdout] = await proc.communicate_utf8_async(null, this._cancellable);
            return stdout?.trim().split('\n')[0] || 'unknown';
        } catch {
            return null;
        }
    }

    async _colorOptions() {
        if (this._hdrMode === 'passthrough')
            return {desc: 'passthrough', args: []};

        const sdrArgs = [
            '--target-colorspace-hint=no',
            '--target-trc=srgb',
            '--target-prim=bt.709',
            `--tone-mapping=${this._toneMapping}`,
            '--hdr-compute-peak=yes',
        ];
        const trc = await this._videoTrc();
        const videoHdr = trc === null ? null : HDR_TRC.includes(trc);
        if (this._hdrMode === 'sdr')
            return {desc: `sdr (video: ${trc ?? '?'})`, args: sdrArgs};

        const outHdr = await this._outputIsHdr();
        if (!outHdr)
            return {desc: `auto: SDR monitor → SDR (video: ${trc ?? '?'})`, args: sdrArgs};
        if (videoHdr === false) {
            // SDR video on HDR monitor: tag as sRGB, compositor maps it to SDR white
            return {
                desc: `auto: HDR monitor, SDR video (${trc})`,
                args: ['--target-colorspace-hint=yes'],
            };
        }
        // HDR (or unknown) video on HDR monitor: PQ output, peak in real display nits. mutter scales to its
        // own reference white; hdr-peak.lua converts back to mpv units (target-peak).
        const args = [
            '--target-colorspace-hint=yes',
            '--target-trc=pq',
            '--target-prim=bt.2020',
            `--tone-mapping=${this._toneMapping}`,
            '--hdr-compute-peak=yes',
        ];
        if (GLib.file_test(HDR_SCRIPT, GLib.FileTest.IS_REGULAR))
            args.push(`--script=${HDR_SCRIPT}`, `--script-opts=hdr-peak-peak=${this._hdrPeak}`);
        else
            args.push(`--target-peak=${this._hdrPeak}`);
        return {
            desc: `auto: HDR monitor, HDR video (${trc ?? '?'}) → real peak ${this._hdrPeak} nits`,
            args,
        };
    }

    async _recheckColor() {
        if (this._destroyed || !this._proc || this._hdrMode === 'passthrough')
            return;
        const {args} = await this._colorOptions();
        if (this._destroyed || !this._proc || args.join(' ') === this._colorArgs?.join(' '))
            return;
        this._log('output color mode changed, restarting mpv');
        this._restarting = true;
        this._proc.force_exit();
    }

    start() {
        this._start().catch(e => this._log(`failed to start the video: ${e.message}`));
    }

    async _start() {
        if (!this._path || !GLib.file_test(this._path, GLib.FileTest.IS_REGULAR)) {
            this._log(`video not found: ${this._path}`);
            return;
        }
        if (!GLib.find_program_in_path('mpv')) {
            this._log('mpv is not installed');
            return;
        }

        const color = await this._colorOptions();
        if (this._destroyed)
            return;
        this._colorArgs = color.args;
        this._log(`video color handling: ${color.desc}`);

        const mon = Main.layoutManager.primaryMonitor;
        const argv = [
            'mpv',
            '--no-config',
            '--really-quiet',
            '--no-terminal',
            '--no-audio',
            '--loop-file=inf',
            '--hwdec=auto-safe',
            '--vo=gpu-next,gpu,',
            '--keepaspect=yes',
            '--panscan=1.0',
            '--border=no',
            '--osc=no',
            '--osd-level=0',
            '--no-input-default-bindings',
            '--input-vo-keyboard=no',
            '--input-cursor=no',
            '--cursor-autohide=always',
            '--stop-screensaver=no',
            '--auto-window-resize=no',
            '--wayland-configure-bounds=no',
            '--wayland-app-id=algdm-bg',
            '--title=algdm-bg',
            `--geometry=${mon.width}x${mon.height}`,
            ...color.args,
            '--',
            this._path,
        ];

        try {
            this._proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            this._log(`failed to start mpv: ${e.message}`);
            return;
        }
        this._pid = parseInt(this._proc.get_identifier());
        this._proc.wait_async(null, () => this._onExit());

        // The window may appear before the map signal
        const existing = global.get_window_actors().find(a => this._owns(a));
        if (existing)
            this._onMap(existing);
    }

    _owns(actor) {
        return this._pid > 0 && actor.get_meta_window()?.get_pid() === this._pid;
    }

    _onMap(actor) {
        if (this._destroyed || this._actor || !this._owns(actor))
            return;

        this._window = actor.get_meta_window();
        this._actor = actor;
        this._actor.connectObject('destroy', () => {
            this._actor = null;
            this._window = null;
            this._dropClones();
        }, this);

        // Remove from window_group: bottom of the stage, transparent;
        // only the clones are visible (a clone overrides opacity).
        const parent = actor.get_parent();
        parent?.remove_child(actor);
        global.stage.add_child(actor);
        global.stage.set_child_below_sibling(actor, null);
        actor.opacity = 0;

        this._resize();
        this._window.connectObject('size-changed', () => this._queueResize(), this);
        this._buildClones();
    }

    _resize() {
        if (!this._window || !this._actor || this._actor.is_destroyed())
            return;
        const mon = Main.layoutManager.primaryMonitor;
        const rect = this._window.get_frame_rect();
        if (rect.width !== mon.width || rect.height !== mon.height)
            this._window.move_resize_frame(true, 0, 0, mon.width, mon.height);
    }

    _queueResize() {
        if (this._resizeId)
            return;
        this._resizeId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._resizeId = 0;
            this._resize();
            return GLib.SOURCE_REMOVE;
        });
    }

    // One container per monitor (from the background layer); the clone fills it.
    setContainers(containers) {
        this._containers = containers;
        this._buildClones();
    }

    _dropClones() {
        this._clones.forEach(c => c.destroy());
        this._clones = [];
    }

    _buildClones() {
        this._dropClones();
        if (!this._actor)
            return;
        for (const container of this._containers) {
            const clone = new Clutter.Clone({
                source: this._actor,
                opacity: 0,
            });
            clone.add_constraint(new Clutter.BindConstraint({
                source: container,
                coordinate: Clutter.BindCoordinate.SIZE,
            }));
            container.insert_child_at_index(clone, 0);
            clone.ease({
                opacity: 255,
                duration: 800,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            this._clones.push(clone);
        }
    }

    _onExit() {
        this._proc = null;
        this._pid = 0;
        if (this._destroyed)
            return;
        if (this._restarting) {
            this._restarting = false;
            this.start();
            return;
        }
        if (this._respawns++ < MAX_RESPAWNS) {
            this._log(`mpv exited, restarting (${this._respawns}/${MAX_RESPAWNS})`);
            this.start();
        } else {
            this._log('mpv exited repeatedly, video disabled');
        }
    }

    destroy() {
        this._destroyed = true;
        this._cancellable.cancel();
        Main.layoutManager.disconnectObject(this);
        if (this._mapId) {
            global.window_manager.disconnect(this._mapId);
            this._mapId = 0;
        }
        if (this._resizeId) {
            GLib.source_remove(this._resizeId);
            this._resizeId = 0;
        }
        this._dropClones();
        this._window?.disconnectObject(this);
        if (this._actor) {
            const actor = this._actor;
            this._actor = null;
            actor.disconnectObject(this);
            // If mutter is already removing the window (e.g. mpv lost its Wayland connection), it destroys
            // the actor after the close animation. Do not reparent it then: it would be disposed during
            // remove_child and the dead actor would land in window_group -> SIGSEGV on GC.
            if (!actor.is_destroyed()) {
                // Put it back where mutter expects it before the window goes away
                actor.hide();
                actor.get_parent()?.remove_child(actor);
                global.window_group.add_child(actor);
            }
        }
        this._window = null;
        this._proc?.force_exit();
        this._proc = null;
    }
}
