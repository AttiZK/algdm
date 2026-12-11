// Static background image: one St.Widget per monitor in the background layer (cover, centered).
// Same interface as VideoBackground (start / setContainers / destroy).

import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import St from 'gi://St';

export class ImageBackground {
    constructor(path, log) {
        this._path = path;
        this._log = log;
        this._ok = false;
        this._widgets = [];
    }

    start() {
        this._ok = !!this._path && GLib.file_test(this._path, GLib.FileTest.IS_REGULAR);
        if (!this._ok)
            this._log(`background image not found: ${this._path}`);
        return this._ok;
    }

    setContainers(containers) {
        this._drop();
        if (!this._ok)
            return;
        const uri = GLib.filename_to_uri(this._path, null);
        for (const container of containers) {
            const w = new St.Widget({
                opacity: 0,
                style: `background-image: url("${uri}"); background-size: cover; background-position: center;`,
            });
            w.add_constraint(new Clutter.BindConstraint({source: container, coordinate: Clutter.BindCoordinate.SIZE}));
            container.insert_child_at_index(w, 0);
            w.ease({opacity: 255, duration: 800, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._widgets.push(w);
        }
    }

    _drop() {
        this._widgets.forEach(w => w.destroy());
        this._widgets = [];
    }

    destroy() {
        this._drop();
    }
}
