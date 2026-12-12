// SPDX-License-Identifier: GPL-2.0-or-later
// Luxon-compatible date formatting (https://moment.github.io/luxon/#/formatting?id=table-of-tokens).
// A run of equal letters is one token; quoted text is literal, two single quotes = apostrophe; unknown runs are literal.
export function luxonFormat(date, fmt, locale) {
    const pad = (n, w = 2) => String(Math.trunc(Math.abs(n))).padStart(w, '0').replace(/^/, n < 0 ? '-' : '');
    const intl = (opts, d = date) => new Intl.DateTimeFormat(locale, opts).format(d);
    const part = (opts, type) => (new Intl.DateTimeFormat(locale, opts).formatToParts(date).find(p => p.type === type) || {}).value || '';
    const off = -date.getTimezoneOffset();
    const offStr = (style) => {
        const sg = off < 0 ? '-' : '+', h = Math.trunc(Math.abs(off) / 60), m = Math.abs(off) % 60;
        if (style === 'narrow') return `${sg}${h}${m ? `:${pad(m)}` : ''}`;
        if (style === 'short') return `${sg}${pad(h)}:${pad(m)}`;
        return `${sg}${pad(h)}${pad(m)}`;
    };
    // ISO week and week-year
    const isoWeek = () => {
        const t = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
        const wd = t.getUTCDay() || 7;
        t.setUTCDate(t.getUTCDate() + 4 - wd);
        const y = t.getUTCFullYear();
        return [y, Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7)];
    };
    const ordinal = () => Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 1)) / 86400000) + 1;
    const h12 = date.getHours() % 12 || 12;
    const D = {year: 'numeric', month: 'numeric', day: 'numeric'};
    const DD = {year: 'numeric', month: 'short', day: 'numeric'};
    const DDD = {year: 'numeric', month: 'long', day: 'numeric'};
    const DDDD = {...DDD, weekday: 'long'};
    const t = {hour: 'numeric', minute: '2-digit'};
    const tt = {...t, second: '2-digit'};
    const H = o => ({...o, hourCycle: 'h23'});
    const tok = {
        S: () => String(date.getMilliseconds()), SSS: () => pad(date.getMilliseconds(), 3),
        u: () => pad(date.getMilliseconds(), 3), uu: () => pad(Math.floor(date.getMilliseconds() / 10)), uuu: () => String(Math.floor(date.getMilliseconds() / 100)),
        s: () => String(date.getSeconds()), ss: () => pad(date.getSeconds()),
        m: () => String(date.getMinutes()), mm: () => pad(date.getMinutes()),
        h: () => String(h12), hh: () => pad(h12),
        H: () => String(date.getHours()), HH: () => pad(date.getHours()),
        Z: () => offStr('narrow'), ZZ: () => offStr('short'), ZZZ: () => offStr('techie'),
        ZZZZ: () => part({timeZoneName: 'short'}, 'timeZoneName'), ZZZZZ: () => part({timeZoneName: 'long'}, 'timeZoneName'),
        z: () => Intl.DateTimeFormat().resolvedOptions().timeZone || '',
        a: () => part({hour: 'numeric', hour12: true}, 'dayPeriod'),
        d: () => String(date.getDate()), dd: () => pad(date.getDate()),
        c: () => String(date.getDay() || 7), E: () => String(date.getDay() || 7),
        ccc: () => intl({weekday: 'short'}), cccc: () => intl({weekday: 'long'}), ccccc: () => intl({weekday: 'narrow'}),
        EEE: () => part({weekday: 'short', day: 'numeric'}, 'weekday'), EEEE: () => part({weekday: 'long', day: 'numeric'}, 'weekday'),
        EEEEE: () => part({weekday: 'narrow', day: 'numeric'}, 'weekday'),
        L: () => String(date.getMonth() + 1), LL: () => pad(date.getMonth() + 1),
        LLL: () => intl({month: 'short'}), LLLL: () => intl({month: 'long'}), LLLLL: () => intl({month: 'narrow'}),
        M: () => String(date.getMonth() + 1), MM: () => pad(date.getMonth() + 1),
        MMM: () => part({month: 'short', day: 'numeric'}, 'month'), MMMM: () => part({month: 'long', day: 'numeric'}, 'month'),
        MMMMM: () => part({month: 'narrow', day: 'numeric'}, 'month'),
        y: () => String(date.getFullYear()), yy: () => pad(date.getFullYear() % 100), yyyy: () => pad(date.getFullYear(), 4), yyyyyy: () => pad(date.getFullYear(), 6),
        G: () => part({era: 'short', year: 'numeric'}, 'era'), GG: () => part({era: 'long', year: 'numeric'}, 'era'), GGGGG: () => part({era: 'narrow', year: 'numeric'}, 'era'),
        kk: () => pad(isoWeek()[0] % 100), kkkk: () => pad(isoWeek()[0], 4),
        W: () => String(isoWeek()[1]), WW: () => pad(isoWeek()[1]),
        o: () => String(ordinal()), ooo: () => pad(ordinal(), 3),
        q: () => String(Math.floor(date.getMonth() / 3) + 1), qq: () => pad(Math.floor(date.getMonth() / 3) + 1),
        D: () => intl(D), DD: () => intl(DD), DDD: () => intl(DDD), DDDD: () => intl(DDDD),
        t: () => intl(t), tt: () => intl(tt), ttt: () => intl({...tt, timeZoneName: 'short'}), tttt: () => intl({...tt, timeZoneName: 'long'}),
        T: () => intl(H(t)), TT: () => intl(H(tt)), TTT: () => intl(H({...tt, timeZoneName: 'short'})), TTTT: () => intl(H({...tt, timeZoneName: 'long'})),
        f: () => intl({...D, ...t}), ff: () => intl({...DD, ...t}), fff: () => intl({...DDD, ...t, timeZoneName: 'short'}), ffff: () => intl({...DDDD, ...t, timeZoneName: 'long'}),
        F: () => intl({...D, ...tt}), FF: () => intl({...DD, ...tt}), FFF: () => intl({...DDD, ...tt, timeZoneName: 'short'}), FFFF: () => intl({...DDDD, ...tt, timeZoneName: 'long'}),
        X: () => String(Math.floor(date.getTime() / 1000)), x: () => String(date.getTime()),
    };
    let out = '';
    for (let i = 0; i < fmt.length;) {
        const ch = fmt[i];
        if (ch === "'") {
            if (fmt[i + 1] === "'") { out += "'"; i += 2; continue; }
            // quoted literal; two single quotes inside = apostrophe
            let j = i + 1;
            for (; j < fmt.length; j++) {
                if (fmt[j] !== "'") { out += fmt[j]; continue; }
                if (fmt[j + 1] === "'") { out += "'"; j++; continue; }
                break;
            }
            i = j + 1;
            continue;
        }
        let j = i;
        while (fmt[j] === ch) j++;
        const run = fmt.slice(i, j);
        try {
            out += /[A-Za-z]/.test(ch) && tok[run] ? tok[run]() : run;
        } catch {
            out += run;
        }
        i = j;
    }
    return out;
}
