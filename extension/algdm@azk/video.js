// Background video: player.js (GTK 4 + GStreamer) runs as a separate Wayland client in the compositor;
// its window is removed from window_group (transparent, bottom of the stage) and drawn per monitor via
// Clutter.Clone. Color: the player hands GTK the video's own color space and mutter maps it to the
// monitor (SDR or HDR), so no per-monitor setup is needed here.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const MAX_RESPAWNS = 3;
// GStreamer's plugin list, built by `algdm install` / `apply`: the greeter's user has an empty cache at
// every start. Used as it is (no check of every plugin, which rescans a few of them for another user and
// home: ~2.5 s) while it is newer than the plugin folder; after a GStreamer update only checked.
const GST_REGISTRY = '/usr/local/share/algdm/gst-registry.bin';
const GST_PLUGIN_DIRS = ['/usr/lib64/gstreamer-1.0', '/usr/lib/x86_64-linux-gnu/gstreamer-1.0',
    '/usr/lib/aarch64-linux-gnu/gstreamer-1.0', '/usr/lib/gstreamer-1.0'];
// the player retitles its window once the first frame is on it (no white or empty frame fades in)
const READY_TITLE = 'algdm-bg ready';
const READY_TIMEOUT = 15;
// the first frame of each video, made by `algdm apply` (<sha1 of the video path>.jpg): shown at once,
// the video fades in over it when it runs
// The poster image, cover fit and centered in its own allocation, the way player.js fits the video
// (laid out in allocate: a size-change notify came too late or not at all, the picture stayed left)
const PosterActor = GObject.registerClass(
class PosterActor extends Clutter.Actor {
    constructor(content, w, h) {
        super({clip_to_allocation: true});
        this._w = w;
        this._h = h;
        this._pic = new Clutter.Actor({content});
        this.add_child(this._pic);
    }

    vfunc_allocate(box) {
        this.set_allocation(box);
        const bw = box.get_width(), bh = box.get_height();
        const s = Math.max(bw / this._w, bh / this._h);
        const pw = this._w * s, ph = this._h * s;
        const x = (bw - pw) / 2, y = (bh - ph) / 2;
        const child = new Clutter.ActorBox();
        child.init_rect(x, y, pw, ph);
        this._pic.allocate(child);
    }
});

const POSTERS = '/usr/local/share/algdm/posters';
const PLAYER = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'player.js']);

function mtime(path) {
    try {
        return Gio.File.new_for_path(path).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null)
            .get_modification_date_time().to_unix();
    } catch {
        return -1;
    }
}

export class VideoBackground {
    constructor(path, log) {
        this._path = path;
        this._log = log;
        this._proc = null;
        this._pid = 0;
        this._window = null;
        this._actor = null;
        this._clones = [];
        this._posters = new Map();
        this._image = null;  // the poster, decoded: {content, w, h}
        this._containers = [];
        this._respawns = 0;
        this._destroyed = false;
        this._mapId = global.window_manager.connect('map', (_wm, actor) => this._onMap(actor));
    }

    start() {
        if (!this._path || !GLib.file_test(this._path, GLib.FileTest.IS_REGULAR)) {
            this._log(`video not found: ${this._path}`);
            return;
        }
        this._loadPoster();
        const gjs = GLib.find_program_in_path('gjs');
        if (!gjs) {
            this._log('gjs is not installed');
            return;
        }
        const mon = Main.layoutManager.primaryMonitor;
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_SILENCE});
        // the greeter has no accessibility bus; the player has nothing to read out anyway
        launcher.setenv('GTK_A11Y', 'none', true);
        // no GDK_DISABLE=dmabuf (it saved ~0.45 s of DMABuf negotiation): since GTK 4.24 the video stays
        // black without DMABuf. The GL renderer instead of Vulkan (~0.2 s less to the first frame, same
        // colors, same CPU load) and no portals (GTK waits for the settings portal at init, ~0.25 s;
        // the player reads no settings) bring it under the old start time.
        launcher.setenv('GDK_DISABLE', 'vulkan', true);
        launcher.setenv('GDK_DEBUG', 'no-portals', true);
        if (Main.sessionMode.isGreeter)
            this._useRegistry(launcher);
        this._t0 = GLib.get_monotonic_time();
        try {
            // stderr: inherited, so the player's errors land in the journal (algdm diag)
            this._proc = launcher.spawnv([gjs, '-m', PLAYER, this._path, `${mon.width}`, `${mon.height}`]);
        } catch (e) {
            this._log(`failed to start the video player: ${e.message}`);
            return;
        }
        this._pid = parseInt(this._proc.get_identifier());
        this._proc.wait_async(null, () => this._onExit());

        // The window may appear before the map signal
        const existing = global.get_window_actors().find(a => this._owns(a));
        if (existing)
            this._onMap(existing);
    }

    _useRegistry(launcher) {
        const reg = mtime(GST_REGISTRY);
        if (reg < 0)
            return;
        launcher.setenv('GST_REGISTRY', GST_REGISTRY, true);
        if (GST_PLUGIN_DIRS.every(d => mtime(d) <= reg))
            launcher.setenv('GST_REGISTRY_UPDATE', 'no', true);
    }

    _owns(actor) {
        return this._pid > 0 && actor.get_meta_window()?.get_pid() === this._pid;
    }

    _onMap(actor) {
        if (this._destroyed || this._actor || !this._owns(actor))
            return;

        this._window = actor.get_meta_window();
        this._actor = actor;
        this._shown = false;
        this._actor.connectObject('destroy', () => {
            this._actor = null;
            this._window = null;
            this._shown = false;
            this._dropClones();
            this._buildPosters();  // while the player restarts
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
        // the clones only once the video is on the window
        if (this._window.get_title() === READY_TITLE) {
            this._showVideo();
            return;
        }
        this._window.connectObject('notify::title', () => {
            if (this._window?.get_title() === READY_TITLE)
                this._showVideo();
        }, this);
        this._readyId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, READY_TIMEOUT, () => {
            this._readyId = 0;
            this._showVideo();
            return GLib.SOURCE_REMOVE;
        });
    }

    _showVideo() {
        if (this._readyId) {
            GLib.source_remove(this._readyId);
            this._readyId = 0;
        }
        if (this._shown || !this._actor)
            return;
        this._shown = true;
        const ms = Math.round((GLib.get_monotonic_time() - this._t0) / 1000);
        this._log(this._window?.get_title() === READY_TITLE ? `video on screen after ${ms} ms`
            : `video: no first frame after ${ms} ms, shown anyway`);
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
        this._buildPosters();
        this._buildClones();
    }

    // the video's first frame, only when it is not older than the video
    _posterPath() {
        if (this._poster === undefined) {
            const p = `${POSTERS}/${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, this._path ?? '', -1)}.jpg`;
            const t = mtime(p);
            this._poster = t >= 0 && t >= mtime(this._path) ? p : null;
        }
        return this._poster;
    }

    // decoded at once (a 4K JPEG: ~60 ms, at greeter start, before the first algdm frame; the async
    // loader took ~0.7 s there, the shell's main loop being busy); once, a player restart reuses it
    _loadPoster() {
        const path = this._image ? null : this._posterPath();
        if (!path)
            return;
        try {
            const pb = GdkPixbuf.Pixbuf.new_from_file(path);
            const content = St.ImageContent.new_with_preferred_size(pb.width, pb.height);
            content.set_bytes(global.stage.context.get_backend().get_cogl_context(), pb.read_pixel_bytes(),
                pb.has_alpha ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888, pb.width, pb.height, pb.rowstride);
            this._image = {content, w: pb.width, h: pb.height};
        } catch (e) {
            this._log(`poster not loaded: ${e.message}`);
        }
    }

    // the first frame filling the actor, cover fit and centered like the player's picture
    posterActor() {
        if (!this._image)
            return null;
        const {content, w, h} = this._image;
        return new PosterActor(content, w, h);
    }

    // until the video runs: its first frame (no fade: what is under it is black)
    _buildPosters() {
        this._dropPosters();
        if (this._shown)
            return;
        for (const container of this._containers) {
            const w = this.posterActor();
            if (!w)
                return;
            w.add_constraint(new Clutter.BindConstraint({source: container, coordinate: Clutter.BindCoordinate.SIZE}));
            container.insert_child_at_index(w, 0);
            this._posters.set(container, w);
        }
    }

    _dropPosters(container) {
        for (const [c, w] of this._posters) {
            if (container && c !== container)
                continue;
            w.destroy();
            this._posters.delete(c);
        }
    }

    _dropClones() {
        this._clones.forEach(c => c.destroy());
        this._clones = [];
    }

    _buildClones() {
        this._dropClones();
        if (!this._actor || !this._shown)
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
            // over the first frame, which goes once the video covers it
            const poster = this._posters.get(container);
            if (poster)
                container.insert_child_above(clone, poster);
            else
                container.insert_child_at_index(clone, 0);
            clone.ease({
                opacity: 255,
                duration: 200,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onStopped: () => this._dropPosters(container),
            });
            this._clones.push(clone);
        }
    }

    _onExit() {
        this._proc = null;
        this._pid = 0;
        if (this._destroyed)
            return;
        if (this._respawns++ < MAX_RESPAWNS) {
            // a moment later: when the whole session is going away (logout, greeter closing), the player
            // only lost its display, and this never runs
            this._respawnId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._respawnId = 0;
                this._log(`video player exited, restarting (${this._respawns}/${MAX_RESPAWNS})`);
                this.start();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this._log('video player exited repeatedly, video disabled');
        }
    }

    destroy() {
        this._destroyed = true;
        if (this._mapId) {
            global.window_manager.disconnect(this._mapId);
            this._mapId = 0;
        }
        for (const id of ['_resizeId', '_readyId', '_respawnId']) {
            if (this[id]) {
                GLib.source_remove(this[id]);
                this[id] = 0;
            }
        }
        this._dropClones();
        this._dropPosters();
        this._window?.disconnectObject(this);
        if (this._actor) {
            const actor = this._actor;
            this._actor = null;
            actor.disconnectObject(this);
            // If mutter is already removing the window (e.g. the player lost its Wayland connection), it destroys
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
