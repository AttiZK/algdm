-- mpv script: real HDR peak brightness under GNOME (mutter) HDR mode.
-- mutter scales PQ to its own reference white (ref_luma, e.g. 336 nits instead of 203), so mpv's
-- nit values end up ref/203 times brighter (a 1000-nit HLG peak lands at ~1650 nits, clipped).
-- Converts the desired real peak to mpv units: target-peak = peak * (mpv max-luma / 10000).
-- No-op on SDR output. Options: --script-opts=hdr-peak-peak=<nits> or script-opts/hdr-peak.conf;
-- 0 = off. A manually set target-peak is never overridden.

local mp = require 'mp'
local opts = {peak = 0}
require('mp.options').read_options(opts, 'hdr-peak')

local PQ_MAX = 10000 -- PQ max that mutter advertises
local applied = false

local function update(_, p)
    if opts.peak <= 0 or type(p) ~= 'table' then return end
    if p.gamma ~= 'pq' then
        if applied then
            mp.set_property('target-peak', 'auto')
            applied = false
        end
        return
    end
    if applied or mp.get_property('target-peak') ~= 'auto' then return end
    local ratio = (p['max-luma'] or PQ_MAX) / PQ_MAX
    local peak = math.max(10, math.floor(opts.peak * ratio + 0.5))
    applied = true
    mp.set_property('target-peak', tostring(peak))
    mp.msg.info(('HDR output: %d nits real peak → target-peak=%d (scale %.3f)'):format(opts.peak, peak, ratio))
end

mp.observe_property('video-target-params', 'native', update)
