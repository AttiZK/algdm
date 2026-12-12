// SPDX-License-Identifier: GPL-2.0-or-later
// algdm background video player: GTK 4 + GStreamer (both part of every GNOME desktop). A separate Wayland
// client, like a normal app: video.js finds its window by PID and clones it onto every monitor.
// No audio, endless loop, cover fit; GStreamer picks the hardware decoder (VA-API) when there is one.
// No GraphicsOffload: the clones make the compositor draw the frames anyway, and with a cropped (cover)
// picture GTK 4.22 floods the log with gdk_subsurface_attach criticals.
//
//   gjs -m player.js <file> [width height]   play (the window size: the primary monitor's)
//   gjs -m player.js --check                 hardware decoders per codec (algdm install / diag)
//   gjs -m player.js --probe <file>          codec, size, frame rate, color of the first video stream (diag)
//   gjs -m player.js --poster <file> <out>   the first frame as a JPEG (algdm apply: shown until the video runs)

import GLib from 'gi://GLib';
import Gst from 'gi://Gst?version=1.0';
import System from 'system';

const CODECS = ['vp9', 'av1', 'h264', 'h265', 'vp8'];
// hardware decoder element prefixes: VA-API, Vulkan Video, NVIDIA (nvcodec), V4L2 stateless (ARM boards)
const HW = ['va', 'vulkan', 'nv', 'v4l2sl'];

function check() {
    Gst.init(null);
    for (const c of CODECS) {
        const hw = HW.map(p => `${p}${c}dec`).filter(n => Gst.ElementFactory.find(n));
        print(`${c}: ${hw.length ? hw.join(' ') : 'software only'}`);
    }
}

async function probe(path) {
    Gst.init(null);
    const {default: GstPbutils} = await import('gi://GstPbutils?version=1.0');
    const info = GstPbutils.Discoverer.new(20 * Gst.SECOND).discover_uri(Gst.filename_to_uri(path));
    const v = info.get_video_streams()[0];
    if (!v) {
        print('no video stream');
        return;
    }
    const caps = v.get_caps().get_structure(0);
    const cm = caps.get_string('colorimetry') ?? '?';
    print(`${caps.get_name()} ${v.get_width()}x${v.get_height()} ${v.get_framerate_num()}/${v.get_framerate_denom()} fps, ` +
        `colorimetry ${cm}, ${(info.get_duration() / Gst.SECOND).toFixed(1)} s`);
}

// The first frame, full size, as a JPEG: video.js shows it at once and fades the running video in over it.
// Written next to <out> and renamed, so a half-written file is never shown.
function poster(path, out) {
    Gst.init(null);
    const pipe = Gst.ElementFactory.make('playbin', null);
    const sink = Gst.parse_bin_from_description('videoconvert ! jpegenc quality=90 snapshot=true ! filesink name=out', true);
    const tmp = `${out}.tmp`;
    sink.get_by_name('out').location = tmp;
    pipe.uri = Gst.filename_to_uri(path);
    pipe.video_sink = sink;
    pipe.flags = 1;  // video only
    pipe.set_state(Gst.State.PLAYING);
    const msg = pipe.get_bus().timed_pop_filtered(30 * Gst.SECOND, Gst.MessageType.EOS | Gst.MessageType.ERROR);
    pipe.set_state(Gst.State.NULL);
    if (msg?.type !== Gst.MessageType.EOS) {
        GLib.unlink(tmp);
        throw new Error(msg ? msg.parse_error()[0].message : 'no frame in 30 s');
    }
    GLib.rename(tmp, out);
}

// ALGDM_PLAYER_DEBUG=1: startup timings on stderr
const T0 = GLib.get_monotonic_time();
const debug = GLib.getenv('ALGDM_PLAYER_DEBUG')
    ? msg => printerr(`algdm-player: ${((GLib.get_monotonic_time() - T0) / 1000).toFixed(0)} ms ${msg}`) : () => {};

async function play(path, w, h) {
    const {default: Gtk} = await import('gi://Gtk?version=4.0');
    Gtk.init();
    debug('gtk ready');
    const loop = new GLib.MainLoop(null, false);
    const fail = msg => {
        printerr(`algdm-player: ${msg}`);
        loop.quit();
        System.exit(1);
    };
    const media = Gtk.MediaFile.new_for_filename(path);
    media.set_loop(true);
    media.set_muted(true);
    media.connect('notify::error', () => media.error && fail(media.error.message));
    media.connect('notify::prepared', () => debug('prepared'));
    // GTK's own loop stalls on the last frame (GStreamer backend: the end-of-stream never arrives), so
    // rewind ourselves: near the end, a frame that is not followed by the next one within 1.5 frame
    // times was the last one. The rewind itself takes no visible time, so the loop stays seamless.
    let lastFrame = 0, frameUs = 40000, endId = 0;
    media.connect('invalidate-contents', () => {
        const now = GLib.get_monotonic_time();
        const gap = now - lastFrame;
        if (gap > 5000 && gap < 200000)
            frameUs = frameUs * 0.8 + gap * 0.2;
        lastFrame = now;
        if (endId)
            GLib.source_remove(endId);
        endId = 0;
        // media.timestamp is updated only every 100 ms
        if (media.duration > 0 && media.timestamp >= media.duration - 500000) {
            endId = GLib.timeout_add(GLib.PRIORITY_HIGH, Math.round(frameUs * 1.5 / 1000), () => {
                endId = 0;
                if (media.playing && !media.seeking)
                    media.seek(0);
                return GLib.SOURCE_REMOVE;
            });
        }
    });
    const picture = new Gtk.Picture({paintable: media, content_fit: Gtk.ContentFit.COVER, can_shrink: true});
    const win = new Gtk.Window({
        title: 'algdm-bg', decorated: false, default_width: w, default_height: h,
        child: picture,
    });
    // black, not the GTK theme's window colour, under the video
    const css = new Gtk.CssProvider();
    css.load_from_string('window { background: black; }');
    Gtk.StyleContext.add_provider_for_display(win.get_display(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    // the first frame decoded -> once it is drawn on the window, a new title tells video.js to show it
    const firstId = media.connect('invalidate-contents', () => {
        media.disconnect(firstId);
        debug('first frame');
        const clock = win.get_frame_clock();
        if (!clock) {
            win.set_title('algdm-bg ready');
            return;
        }
        const paintId = clock.connect('after-paint', () => {
            clock.disconnect(paintId);
            debug('first frame drawn');
            win.set_title('algdm-bg ready');
        });
    });
    win.connect('close-request', () => {
        loop.quit();
        return false;
    });
    win.present();
    media.play();
    await loop.runAsync();
}

const [arg, ...rest] = ARGV;
try {
    if (arg === '--check')
        check();
    else if (arg === '--probe' && rest[0])
        await probe(rest[0]);
    else if (arg === '--poster' && rest[1])
        poster(rest[0], rest[1]);
    else if (arg && !arg.startsWith('-'))
        await play(arg, parseInt(rest[0]) || 1920, parseInt(rest[1]) || 1080);
    else
        printerr('usage: gjs -m player.js <file> [width height] | --check | --probe <file> | --poster <file> <out.jpg>');
} catch (e) {
    printerr(`algdm-player: ${e.message}`);
    System.exit(1);
}
