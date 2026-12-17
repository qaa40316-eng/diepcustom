/*
    DiepCustom - custom tank game server that shares diep.io's WebSocket protocol
    Copyright (C) 2022 ABCxFF (github.com/ABCxFF)

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published
    by the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program. If not, see <https://www.gnu.org/licenses/>
*/


// Seasonal effect (per-client, localStorage "seasonalEffect"):
// Christmas gift shapes + candy-swirl tanks, drawn client-side only.
// Performance: NO extra entities (1000 XP shapes stay 1000 entities).
// Gift colours are a local palette override in Module.loadColors;
// ribbon cross / candy swirl are painted in the canvas fill() wrapper
// below, only for shapes/tanks actually drawn on screen. Other
// players are unaffected; the server never hears about the setting.
window.__seasonalEffect = (() => {
    try { return window.localStorage.getItem("seasonalEffect") === "christmas" ? "christmas" : "none"; }
    catch { return "none"; }
})();
// Gift palette by server colour index (see src/Const/Enums.ts):
// 8 square=red, 9 triangle=green, 10 pentagon=gold, 11 crasher=white,
// 14 box=true white (server candy discs use Color.Box, whose stock
// 0xBBBBBB rendered as a grey wash over the tank body -- Christmas
// viewers get actual white; maze walls whiten too, seasonally),
// 18 hexagon=deep red. Shiny (7) deliberately untouched.
// Only hexagon (light pink) + box white are recoloured. Square /
// triangle / pentagon / crasher keep original colours so bosses
// sharing them (Defender, Guardian, Summoner) stay fully original;
// XP shapes just get ribbons on their original colours (user:
// Defender completely back to original).
window.__christmasPalette = { 14: 0xFFFFFF, 18: 0xFFD6E7 };
window.__setSeasonalEffect = value => {
    window.__seasonalEffect = value === "christmas" ? "christmas" : "none";
    try { window.localStorage.setItem("seasonalEffect", window.__seasonalEffect); } catch { /* private mode */ }
    // Re-apply palette immediately (gift colours on/off without reload).
    try { if (typeof Module !== "undefined" && Module.loadColors) Module.loadColors(); } catch { /* not ready */ }
    // Candy skin is server child entities sent only to Christmas
    // viewers; tell the server this client's setting.
    window.__sendSeasonalEffect();
};
// Send seasonal setting via render socket AND HTTP poll (below).
// Render pairing proved unreliable (serverAck stayed null: token
// expiry in menu, same-IP reconnect ambiguity, and the stream only
// sends once a body exists), so HTTP is the reliable path, exactly
// like /api/scores. Render path kept as a fast path when paired.
window.__seasonalServerAck = null;
window.__seasonalAckSource = "";
window.__seasonalAckMatched = 0;
window.__sendSeasonalEffect = () => {
    try {
        const rs = window.__renderStateSocket;
        if (rs && rs.readyState === 1)
            rs.send(JSON.stringify({ type: "setSeasonalEffect",
                christmas: window.__seasonalEffect === "christmas" }));
    } catch { /* HTTP poll below */ }
    window.__pollSeasonalEffect?.();
};
// API base must ignore query/hash: config.js builds API_URL from
// location.href, so any ?debugChristmas=1 turned fetches into
// "/?debugChristmas=1api/servers" and the client stuck on Loading.
// Derive from origin + directory pathname instead (config.js itself
// is not edited: the live copy carries user changes). All loader
// API fetches use API_BASE; WebSocket URLs already use location.host.
const API_BASE = (() => {
    const path = window.location.pathname || "/";
    const dir = path.endsWith("/") ? path : path.slice(0, path.lastIndexOf("/") + 1);
    return `${window.location.origin || ""}${dir}api/`;
})();
// HTTP seasonal delivery: poll /api/seasonal with mode/name/effect;
// server sets seasonalChristmas on matching client(s) (mode+name,
// fallback same IP) and returns ack + matched count. Polls every
// second until acked with matched>0, then every 5s so a respawn /
// mode switch (new server Client) re-applies without user action.
window.__pollSeasonalEffect = async () => {
    try {
        const name = window.__ownName
            || (() => { try { return localStorage.getItem("name") || ""; } catch { return ""; } })();
        const q = new URLSearchParams({
            mode: window.__scoreMode || "",
            name: name || "",
            effect: window.__seasonalEffect === "christmas" ? "christmas" : "none"
        });
        const res = await fetch(`${API_BASE}seasonal?${q}`, { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (typeof data.ack === "boolean" && data.matched > 0) {
            window.__seasonalServerAck = data.ack;
            window.__seasonalAckSource = "http";
            window.__seasonalAckMatched = data.matched;
        }
    } catch { /* next poll retries */ }
};
setInterval(() => {
    const want = window.__seasonalEffect === "christmas";
    if (window.__seasonalServerAck !== want || !window.__seasonalAckMatched)
        window.__pollSeasonalEffect();
}, 1000);
setInterval(() => window.__pollSeasonalEffect(), 5000);
(function christmasCanvas() {
    const giftFills = new Set(["#ffe869", "#fc7677", "#768dfc"]);
    // Hexagon (colour index 18) sits past the original WASM palette,
    // so net_replace_color may not take and the body can arrive in
    // its default light-pink (or the server's light cyan). A large
    // 6-gon in any of those fills is repainted deep red below before
    // the ribbon goes on, instead of trusting the palette override.
    const hexagonFills = new Set(["#9d0c1d", "#c1121f", "#35c4dc",
        "#f177dd", "#fc7677", "#f4a7c3", "#f8bbd0", "#ffc0cb"]);
    const isHexagonFill = style => {
        if (hexagonFills.has(style)) return true;
        // Any other light-pink fill (exact WASM default unknown).
        const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(style);
        if (!m) return false;
        const [r, g, b] = m.slice(1).map(v => parseInt(v, 16));
        return r > 200 && g > 110 && g < 215 && b > 140 && r > b && b > g;
    };
    // Tank / dominator / Arena Closer / boss body colours: tank blue,
    // team blue/red/purple/green, neutral yellow (AC), fallen grey,
    // box grey, shiny green (Decade boss), necro orange, pentagon
    // blue (Defender), crasher pink (Guardian/Summoner variants).
    const tankFills = new Set(["#00b2e1", "#f14e54", "#bf7ff5", "#00e16e",
        "#ffe869", "#c0c0c0", "#bbbbbb", "#8aff69", "#fcc376", "#768dfc", "#f177dd"]);
    const proto = CanvasRenderingContext2D.prototype;
    const origBegin = proto.beginPath, origMove = proto.moveTo,
          origLine = proto.lineTo, origArc = proto.arc, origFill = proto.fill,
          origEllipse = proto.ellipse, origStroke = proto.stroke,
          origDrawImage = proto.drawImage;
    let points = [], circle = null;
    const on = () => window.__seasonalEffect === "christmas";
    // Candy is for in-game tanks only. Lobby/menu UI sprites (the
    // Game mode button, 110x49) classify as tank-like discs and got
    // the swirl while real tanks did not, so gate on hasTank (the
    // same signal input.js uses for exit button vs lobby MENU).
    // Cached 250ms: drawImage fires many times per frame.
    let inGameCache = false, inGameAt = 0;
    const inGame = () => {
        const now = Date.now();
        if (now - inGameAt < 250) return inGameCache;
        inGameAt = now;
        try { inGameCache = !!window.input?.should_prevent_unload?.(); }
        catch { inGameCache = false; }
        return inGameCache;
    };
    // Diagnostics (?debugChristmas=1): the tank skin was not showing in the
    // real game although the harness passed, so count every fill by
    // style / point count / radius and every skip reason. A user
    // screenshot of the overlay then shows exactly which detection
    // step the real WASM body fill fails (colour, alpha, Path2D,
    // radius, roundness) instead of guessing again.
    const dbg = window.__christmasDebug = {
        fills: 0, candy: 0, candyStroke: 0, candyFlush: 0, ribbon: 0,
        bodyDetected: 0, candyImmediate: 0, candyError: "", lastBody: "",
        candyVariants: [0, 0, 0], // white / white+red / white+green
        alphaSkip: 0, path2d: 0, smallRadius: 0, notBody: 0,
        spriteAccept: 0, spriteReject: 0, lastSprite: "",
        styles: {}, examples: {},
        // Every drawImage form BEFORE any candidate filter, so a
        // screenshot shows the actual tank blit (argc, source and
        // dest sizes, screen size, alpha, dest canvas) even when a
        // filter drops it -- accept/reject alone hid that.
        drawImages: {}, drawExamples: {}, spriteSkip: {}
    };
    const dbgOn = /[?&]debugChristmas=1\b/.test(window.location?.search || "");
    if (dbgOn) {
        const show = () => {
            let el = document.getElementById("christmasDebug");
            if (!el) {
                el = document.createElement("div");
                el.id = "christmasDebug";
                el.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:99999;" +
                    "background:rgba(0,0,0,.75);color:#fff;font:12px monospace;" +
                    "padding:8px;white-space:pre;pointer-events:none;max-width:92vw";
                document.body.appendChild(el);
            }
            const top = Object.entries(dbg.styles).sort((a, b) => b[1] - a[1])
                .slice(0, 8).map(([s, c]) => `${s} x${c} ${dbg.examples[s] || ""}`).join("\n");
            const topDraw = Object.entries(dbg.drawImages).sort((a, b) => b[1] - a[1])
                .slice(0, 8).map(([s, c]) => `draw ${s} x${c} ${dbg.drawExamples[s] || ""}`).join("\n");
            const skips = Object.entries(dbg.spriteSkip)
                .map(([s, c]) => `${s}=${c}`).join(" ");
            el.textContent = `christmas=${window.__seasonalEffect} serverAck=${window.__seasonalServerAck}(${window.__seasonalAckSource || "-"} matched=${window.__seasonalAckMatched || 0}) fills=${dbg.fills} ` +
                `candy=${dbg.candy}(stroke ${dbg.candyStroke}/flush ${dbg.candyFlush}) ` +
                `variants W/WR/WG=${dbg.candyVariants.join("/")} ribbon=${dbg.ribbon}\n` +
                `alphaSkip=${dbg.alphaSkip} path2d=${dbg.path2d} small=${dbg.smallRadius} notBody=${dbg.notBody}\n` +
                `bodyDetected=${dbg.bodyDetected} immediate=${dbg.candyImmediate} lastBody=${dbg.lastBody} err=${dbg.candyError}\n` +
                `sprite accept=${dbg.spriteAccept} reject=${dbg.spriteReject} lastSprite=${dbg.lastSprite}\nlastReject=${dbg.lastReject || "-"}\nskip ${skips}\n${topDraw}\n${top}`;
        };
        setInterval(show, 500);
    }
    // Path2D support: if the WASM client fills a Path2D instead of
    // the current path, record its geometry too (fill(path) used to
    // be skipped entirely via the argument check).
    const path2dGeo = typeof WeakMap !== "undefined" ? new WeakMap() : null;
    if (typeof Path2D !== "undefined" && path2dGeo) {
        const pp = Path2D.prototype;
        const geo = p => {
            let g = path2dGeo.get(p);
            if (!g) { g = { points: [], circle: null }; path2dGeo.set(p, g); }
            return g;
        };
        const oMove = pp.moveTo, oLine = pp.lineTo, oArc = pp.arc;
        if (oMove) pp.moveTo = function (x, y) { if (on()) geo(this).points.push([x, y]); return oMove.call(this, x, y); };
        if (oLine) pp.lineTo = function (x, y) { if (on()) geo(this).points.push([x, y]); return oLine.call(this, x, y); };
        if (oArc) pp.arc = function (x, y, r, ...a) { if (on()) geo(this).circle = { x, y, r }; return oArc.call(this, x, y, r, ...a); };
    }
    // Candy swirl is deferred until after the border stroke:
    // drawing right after fill() left the skin under the stroke (and
    // under any same-path redraw), which may be why the earlier snow
    // cap was invisible in game. Pending candy flushes at stroke(),
    // or at the next beginPath() (rebuilding the body clip from the
    // captured polygon / circle + transform) if never stroked.
    let pendingCandy = null;
    // Boss/trap repaint: fill is repainted in fill(), but the border
    // stroke that follows still uses the gift-palette dark shade
    // (Defender green border + green traps). Remember the original
    // colour so stroke() can repaint the border too.
    let pendingRepaintStroke = null;
    const darken = hex => {
        const n = parseInt(hex.slice(1), 16);
        const f = v => Math.round(v * 0.72).toString(16).padStart(2, "0");
        return "#" + f(n >> 16) + f((n >> 8) & 255) + f(n & 255);
    };
    // Candy variants (user spec): 3 kinds randomly -- white only,
    // white+red, white+green candy-cane circular swirl stripes.
    // The canvas fill gives no entity id, so a variant cannot be
    // hashed from identity; hashing position would flicker as the
    // tank moves. Instead each on-screen body is tracked across
    // frames by nearest predicted screen position (+ radius match)
    // and inherits its track's variant, so a tank keeps its kind
    // while it stays on screen. A newly seen body gets the next
    // kind in a randomly-offset rotation (balanced 1/3 each).
    // Limits: a tank that leaves the screen >1.5s, teleports, or
    // crosses exactly through another same-size tank may be
    // re-assigned / swap kinds -- unavoidable without entity ids.
    const candyTracks = [];
    let candyCounter = Math.floor(Math.random() * 3);
    const assignCandyVariant = (sx, sy, sr) => {
        const now = Date.now();
        for (let i = candyTracks.length - 1; i >= 0; i--)
            if (now - candyTracks[i].last > 1500) candyTracks.splice(i, 1);
        let best = null, bestDist = Infinity;
        for (const tr of candyTracks) {
            const dt = Math.min(now - tr.last, 250);
            const px = tr.x + tr.vx * dt, py = tr.y + tr.vy * dt;
            const dist = Math.hypot(sx - px, sy - py);
            const ratio = sr / tr.r;
            if (dist < Math.max(70, sr * 2) && ratio > 0.55 && ratio < 1.8 &&
                    dist < bestDist) { best = tr; bestDist = dist; }
        }
        if (best) {
            const dt = now - best.last;
            if (dt > 4) { // smooth velocity (includes camera motion)
                best.vx = best.vx * 0.6 + ((sx - best.x) / dt) * 0.4;
                best.vy = best.vy * 0.6 + ((sy - best.y) / dt) * 0.4;
            }
            best.x = sx; best.y = sy; best.r = sr; best.last = now;
            return best.variant;
        }
        const variant = candyCounter++ % 3;
        candyTracks.push({ x: sx, y: sy, vx: 0, vy: 0, r: sr, variant, last: now });
        if (candyTracks.length > 128) candyTracks.shift();
        return variant;
    };
    const candyColors = [["#ffffff"], ["#ffffff", "#d62828"], ["#ffffff", "#1b8a4b"]];
    const drawCandy = (ctx, body, pts, clipToPath, variant = 0) => {
        const { x, y, r } = body;
        const rx = body.rx || r, ry = body.ry || r;
        ctx.save();
        // Always rebuild the clip from captured geometry: for
        // fill(Path2D), ctx.clip() would clip the (unrelated) current
        // path, letting the swirl overflow as a stretched ellipse.
        if (pts && pts.length >= 3) {
            origBegin.call(ctx);
            origMove.call(ctx, pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) origLine.call(ctx, pts[i][0], pts[i][1]);
            ctx.closePath(); ctx.clip();
        } else if (origEllipse && rx !== ry) {
            origBegin.call(ctx); origEllipse.call(ctx, x, y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
        } else { origBegin.call(ctx); origArc.call(ctx, x, y, r, 0, Math.PI * 2); ctx.clip(); }
        // Candy-cane circular swirl over the ORIGINAL body colour
        // (body is not recoloured): a thick spiral from the centre
        // outward, clipped to the body shape, striped in the
        // variant's colours (white / white+red / white+green).
        // Drawn as ~10 band runs, not per-segment strokes, so 20
        // tanks cost ~200 strokes/frame, not ~1500.
        ctx.translate(x, y);
        ctx.lineWidth = Math.min(rx, ry) * 0.3;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const turns = 2.25, steps = 72, bands = 10;
        const spiral = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps, a = t * turns * Math.PI * 2, rad = t * r * 1.05;
            spiral.push([Math.cos(a) * rad * rx / r, Math.sin(a) * rad * ry / r]);
        }
        const colors = candyColors[variant] || candyColors[0];
        for (let b = 0; b < bands; b++) {
            const from = Math.floor(b * steps / bands);
            const to = Math.min(steps, Math.ceil((b + 1) * steps / bands));
            ctx.strokeStyle = colors[b % colors.length];
            origBegin.call(ctx);
            origMove.call(ctx, spiral[from][0], spiral[from][1]);
            for (let i = from + 1; i <= to; i++)
                origLine.call(ctx, spiral[i][0], spiral[i][1]);
            origStroke.call(ctx);
        }
        ctx.restore();
        dbg.candy++;
        dbg.candyVariants[variant] = (dbg.candyVariants[variant] || 0) + 1;
    };
    const flushCandy = () => {
        if (!pendingCandy) return;
        const { ctx, body, pts, transform, variant } = pendingCandy;
        pendingCandy = null;
        try {
            ctx.save();
            if (transform && ctx.setTransform) ctx.setTransform(transform);
            drawCandy(ctx, body, pts, false, variant);
            ctx.restore();
            dbg.candyFlush++;
        } catch (e) { dbg.candyError = String(e?.message || e); }
    };
    proto.beginPath = function (...a) {
        if (on()) { flushCandy(); points = []; circle = null; }
        return origBegin.apply(this, a);
    };
    proto.stroke = function (...a) {
        if (on() && pendingRepaintStroke && pendingRepaintStroke.ctx === this && !a.length) {
            // The next stroke may be a barrel (grey) drawn between body
            // fill and body border -- repainting that made Defender's
            // trap launcher border red and left the body border green.
            // Only consume the pending repaint on a coloured stroke.
            const ss = String(this.strokeStyle).toLowerCase();
            const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(ss)
                || /^rgba?\((\d+),(\d+),(\d+)/.exec(ss);
            if (m && pendingRepaintStroke.gift !== "#f5f5f5") {
                const v = m.slice(1).map(x => parseInt(x, ss.startsWith("#") ? 16 : 10));
                if (Math.max(...v) - Math.min(...v) < 24) {
                    return origStroke.apply(this, a);
                }
            }
            this.save();
            this.strokeStyle = darken(pendingRepaintStroke.color);
            const r = origStroke.apply(this, a);
            this.restore();
            pendingRepaintStroke = null;
            return r;
        }
        const result = origStroke.apply(this, a);
        if (on() && pendingCandy && pendingCandy.ctx === this && !a.length) {
            const { body, pts, transform, variant } = pendingCandy;
            pendingCandy = null;
            // Redraw under the transform captured at fill() time, NOT
            // whatever transform is current at stroke() time: canvas
            // path geometry is stored in device space, but our spiral
            // is drawn in user space, so if the WASM client reset /
            // changed the transform between fill and stroke (it has
            // setTransformNormalize), a unit-circle body (arc(0,0,1)
            // under scale(radius)) got a 1px spiral at the origin,
            // clipped away by the body -- invisible. The ribbon,
            // drawn immediately inside fill() under the fill-time
            // transform, worked; candy must do the same (see fill).
            try {
                this.save();
                if (transform && this.setTransform) this.setTransform(transform);
                drawCandy(this, body, pts, false, variant);
                this.restore();
                dbg.candyStroke++;
            } catch (e) { dbg.candyError = String(e?.message || e); }
        }
        return result;
    };
    proto.moveTo = function (x, y) { if (on() && points.length < 512) points.push([x, y]); return origMove.call(this, x, y); };
    proto.lineTo = function (x, y) { if (on() && points.length < 512) points.push([x, y]); return origLine.call(this, x, y); };
    proto.arc = function (x, y, r, ...a) { if (on()) circle = { x, y, r }; return origArc.call(this, x, y, r, ...a); };
    if (origEllipse) proto.ellipse = function (x, y, rx, ry, ...a) {
        if (on()) circle = { x, y, r: Math.max(rx, ry) };
        return origEllipse.call(this, x, y, rx, ry, ...a);
    };
    // Normalise #rgb / #rrggbb / rgb() / rgba() fill styles to #rrggbb.
    const normStyle = raw => {
        let style = String(raw).toLowerCase().replace(/\s/g, "");
        const rgb = /^rgba?\((\d+),(\d+),(\d+)(?:,[\d.]+)?\)$/.exec(style);
        if (rgb) return "#" + rgb.slice(1).map(v => (+v).toString(16).padStart(2, "0")).join("");
        const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(style);
        if (short) return "#" + short.slice(1).map(v => v + v).join("");
        return style;
    };
    proto.fill = function (...a) {
        const result = origFill.apply(this, a);
        if (!on()) return result;
        // fill(path) / fill(path, rule): geometry from Path2D record;
        // fill("evenodd") keeps the current path.
        let srcPoints = points, srcCircle = circle;
        if (a.length && typeof a[0] === "object" && a[0] !== null) {
            dbg.path2d++;
            const g = path2dGeo?.get(a[0]);
            if (!g) return result;
            srcPoints = g.points; srcCircle = g.circle;
        }
        if (this.globalAlpha < 0.5) { dbg.alphaSkip++; return result; }
        try {
            const style = normStyle(this.fillStyle);
            dbg.fills++;
            dbg.styles[style] = (dbg.styles[style] || 0) + 1;
            // Screen-space scale so thresholds work under any transform.
            let scale = 1;
            try { const t = this.getTransform(); scale = Math.hypot(t.a, t.b) || 1; } catch { /* old canvas */ }
            // Dedupe consecutive / closing duplicate vertices.
            const pts = [];
            for (const p of srcPoints) {
                const q = pts[pts.length - 1];
                if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.01) pts.push(p);
            }
            if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0],
                    pts[0][1] - pts[pts.length - 1][1]) <= 0.01) pts.pop();
            let cx = 0, cy = 0;
            for (const [x, y] of pts) { cx += x; cy += y; }
            if (pts.length) { cx /= pts.length; cy /= pts.length; }
            // The WASM client draws round bodies as many-sided polygons
            // (not arc()), so detect a body as an arc OR a >=9-gon whose
            // vertices sit at a near-constant distance from the centroid.
            // Detection is deliberately colour-tolerant now: the exact
            // body shade in the real client evidently was not in
            // tankFills (the skin never showed), so any large round fill
            // that is not a barrel/border grey or a gift shape counts,
            // plus any large tank-coloured polygon (square Necromancer,
            // octagon summoners, Decade decagon).
            let body = srcCircle, rMin = 1e9, rMax = 0;
            for (const [x, y] of pts) {
                const d = Math.hypot(x - cx, y - cy);
                if (d < rMin) rMin = d;
                if (d > rMax) rMax = d;
            }
            if (!body && pts.length >= 9 && rMax > 0 && rMin / rMax > 0.45)
                body = { x: cx, y: cy, r: rMax };
            if (!body && tankFills.has(style) && pts.length >= 3 && rMax > 0)
                body = { x: cx, y: cy, r: rMax };
            dbg.examples[style] =
                `pts=${pts.length} r=${Math.round((body?.r ?? rMax) * scale)}` +
                ` round=${rMax ? (rMin / rMax).toFixed(2) : "-"} a=${this.globalAlpha}`;
            const noCandyFills = new Set(["#ffffff", ...giftFills]);
            // Shiny XP shapes are #8aff69 -- the same green as the
            // Decade boss body, which is why candy landed on shiny
            // shapes: tankFills contains that green and any >=3-gon
            // in a tank colour counted as a body. Polygon side count
            // separates them: XP shapes/traps/shields are 3/5/6/7-gons
            // (triangle/pentagon/hexagon/crasher) and never get candy;
            // real polygon bodies are the square Necromancer (4, necro
            // orange), octagon summoners (8, tank/team colour) and
            // Decade (10). Arc / >=9-gon bodies are tanks as before.
            const polygonShape = pts.length >= 3 && pts.length <= 8 &&
                !(pts.length === 4 && style === "#fcc376") &&
                !(pts.length === 8 && tankFills.has(style) &&
                  style !== "#8aff69" && !giftFills.has(style));
            // Candy radius threshold must scale with the canvas, not
            // be a fixed 10px: screen radius = worldSize * FOV *
            // canvasScale, and FOV shrinks as level rises while size
            // grows, so lvl1 product is 50*.55=27.5 vs lvl60
            // 90*.411=37 -- on a phone canvas lvl60 clears 10px but
            // smaller tanks fall under it (user: skin only on lvl60).
            // 1.4% of the canvas short side sits between a lvl1 tank
            // (~2.1% on phone, 27.5px at 1080p) and bullets/minions
            // (bullet r~21*FOV~11.6, minion 33*FOV~14.5 at 1080p,
            // both under 1.4% of 1080=15.1; phone 390*.014=5.5).
            const minCandyR = Math.max(4, Math.min(
                this.canvas?.width || 0, this.canvas?.height || 0) * 0.014);
            // Boss projectiles/drones share XP-shape colours, so the
            // gift palette recolours them (Defender auto-turret bullets
            // turned green). Round gift-coloured fills are projectiles
            // (XP shapes are polygons with ribbons): repaint original.
            const projectileOriginal = { "#1b8a4b": "#fc7677", "#f5f5f5": "#f177dd",
                "#d62828": "#ffe869", "#f2b705": "#768dfc" }[style];
            if (projectileOriginal && (srcCircle || pts.length >= 9)) {
                this.save();
                this.fillStyle = projectileOriginal;
                origFill.apply(this, a);
                this.restore();
                pendingRepaintStroke = { ctx: this, color: projectileOriginal, gift: style };
                return result;
            }
            if (false && body && body.r * scale >= minCandyR && !noCandyFills.has(style) &&
                    !polygonShape && inGame()) {
                dbg.bodyDetected++;
                dbg.lastBody = `${style} pts=${pts.length} r=${body.r.toFixed(2)}` +
                    ` scale=${scale.toFixed(2)} screenR=${(body.r * scale).toFixed(1)} a=${this.globalAlpha}`;
                flushCandy();
                let transform = null;
                try { transform = this.getTransform(); } catch { /* old canvas */ }
                // Screen-space centre for variant tracking (local
                // coords alone would jump with the camera transform).
                const t = transform || { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
                const variant = assignCandyVariant(
                    t.a * body.x + t.c * body.y + t.e,
                    t.b * body.x + t.d * body.y + t.f,
                    body.r * scale);
                // Draw IMMEDIATELY, exactly like the gift ribbon below
                // (which works in game): same fill-time transform,
                // same current path as clip. Deferring to stroke()
                // alone left the skin invisible in the real client
                // while the ribbon showed -- the only difference
                // between the two paths was the deferral. Still keep
                // pendingCandy so stroke()/beginPath() redraws it on
                // top of the border under the captured transform.
                try {
                    drawCandy(this, body, pts, true, variant);
                    dbg.candyImmediate++;
                } catch (e) { dbg.candyError = String(e?.message || e); }
                pendingCandy = { ctx: this, body, pts: pts.slice(), transform, variant };
            } else if (pts.length === 3 && rMax * scale > minCandyR * 2.6 && /^#[0-9a-f]{6}$/.test(style)
                    && parseInt(style.slice(3,5),16) > parseInt(style.slice(1,3),16) + 20
                    && parseInt(style.slice(3,5),16) > parseInt(style.slice(5,7),16) + 20) {
                // Defender damage flash: lightened gift green, not in
                // giftFills. Large green triangle = Defender flashing;
                // repaint light red like the original flash.
                this.save();
                this.fillStyle = "#ff9d9e";
                origFill.apply(this, a);
                this.restore();
                pendingRepaintStroke = { ctx: this, color: "#fc7677", gift: style };
                dbg.notBody++;
            } else if ((!body || polygonShape) && pts.length >= 3 && pts.length <= 8 &&
                    (giftFills.has(style) || (pts.length === 6 && isHexagonFill(style)))) {
                // Gift ribbon: cross rotated with the shape. Orientation
                // comes from the FIRST vertex (centroid -> pts[0]), never
                // from picking an edge: a regular polygon's edges are
                // equal, so "longest edge" flipped between near-tied
                // edges as the shape spun and the ribbon kept jumping /
                // spinning on triangles, pentagons, hexagons and
                // crashers (the square only looked stable because the
                // first edge kept winning its ties). The WASM client
                // emits vertices in a fixed order starting from the
                // shape's rotation, so pts[0] tracks that rotation
                // continuously. The per-side-count offset
                // (pi/2 + pi/n) is the direction of the first edge, so
                // ribbon arms stay parallel to the sides -- for the
                // square this is exactly the old edge angle.
                let rMax = 0;
                for (const [x, y] of pts)
                    rMax = Math.max(rMax, Math.hypot(x - cx, y - cy));
                if (pts.length === 3 && style === "#f5f5f5") {
                    this.save();
                    this.fillStyle = "#f177dd";
                    origFill.apply(this, a);
                    this.restore();
                    pendingRepaintStroke = { ctx: this, color: "#f177dd", gift: style };
                    dbg.notBody++;
                } else if (pts.length <= 4 && rMax * scale > minCandyR * 2.6) {
                    // Boss-sized triangle/square (Guardian 135,
                    // Defender 150, Summoner 150) vs XP shapes (55):
                    // bosses stay original in Christmas mode. The
                    // gift palette already recoloured them (Guardian
                    // crasher-pink -> white, Defender triangle ->
                    // green, Summoner square -> red), so repaint the
                    // original colour and skip the ribbon.
                    const original = style === "#f5f5f5" ? "#f177dd"
                        : style === "#1b8a4b" ? "#fc7677"
                        : style === "#d62828" ? "#ffe869" : null;
                    if (original) {
                        this.save();
                        this.fillStyle = original;
                        origFill.apply(this, a);
                        this.restore();
                        pendingRepaintStroke = { ctx: this, color: original, gift: style };
                    }
                    dbg.notBody++;
                } else if (pts.length === 6 && style === "#fc7677") {
                    // Defender trap: traps carry StyleFlags.isStar, so
                    // the client draws a 6-point star (alternating
                    // radii), never a plain triangle -- a green 6-gon
                    // is a trap, not a gift triangle (hexagons are
                    // deep red). Traps stay original too (user:
                    // Defender traps + border not reverted): repaint
                    // EnemyTriangle red, border via stroke repaint.
                    this.save();
                    this.fillStyle = "#fc7677";
                    origFill.apply(this, a);
                    this.restore();
                    pendingRepaintStroke = { ctx: this, color: "#fc7677", gift: style };
                    dbg.notBody++;
                } else if (rMax * scale >= 8 &&
                        // Pink/cyan 6-gons only count as hexagons when
                        // large; small ones keep their own colours.
                        (giftFills.has(style) || rMax * scale >= 20)) {
                    const n = pts.length;
                    const ribbonAngle = Math.atan2(pts[0][1] - cy, pts[0][0] - cx)
                        + Math.PI / 2 + Math.PI / n;
                    // Hexagon body repaint (see hexagonFills): deep red
                    // gift, gold ribbon. Only large 6-gons, so small
                    // hex shields/traps in other colours are untouched;
                    // shiny hexagons are green (index 7) and never match.
                    const isHexagon = n === 6 && isHexagonFill(style) &&
                        rMax * scale >= 20;
                    if (isHexagon) {
                        // Light pink, paler than crasher pink (user).
                        // Always repaint + set border: when the palette
                        // already gives light pink, the WASM border is
                        // a pale shade that disappears (user report).
                        this.save();
                        this.fillStyle = "#ffd6e7";
                        origFill.apply(this, a);
                        this.restore();
                        // Draw border ourselves too: WASM may stroke
                        // before fill, so pending repaint alone missed.
                        this.save();
                        this.strokeStyle = "#d6336c";
                        this.lineWidth = Math.max(this.lineWidth, rMax * 0.14);
                        origStroke.apply(this, a);
                        this.restore();
                        pendingRepaintStroke = { ctx: this, color: "#e75480", gift: style };
                    }
                    this.save();
                    // Rebuild clip from captured pts (fill(Path2D):
                    // clip() alone clips the wrong current path).
                    origBegin.call(this);
                    origMove.call(this, pts[0][0], pts[0][1]);
                    for (let i = 1; i < pts.length; i++) origLine.call(this, pts[i][0], pts[i][1]);
                    this.closePath(); this.clip();
                    this.translate(cx, cy); this.rotate(ribbonAngle);
                    if (isHexagon) {
                        // Bow on top (user: only a bow, no ribbon cross):
                        // two loops + knot, deep red on light pink.
                        const bw = rMax * 0.62, bh = rMax * 0.42;
                        this.fillStyle = "#d62828";
                        for (const dir of [-1, 1]) {
                            origBegin.call(this);
                            origMove.call(this, 0, 0);
                            this.quadraticCurveTo(dir * bw, -bh, dir * bw, 0);
                            this.quadraticCurveTo(dir * bw, bh, 0, 0);
                            this.closePath();
                            origFill.call(this);
                        }
                        origBegin.call(this);
                        origArc.call(this, 0, 0, rMax * 0.16, 0, Math.PI * 2);
                        this.fillStyle = "#9d0c1d";
                        origFill.call(this);
                    } else {
                        this.fillStyle = style === "#ffe869" ? "#d62828" : "#ffffff";
                        const w = rMax * 0.34, len = rMax * 2.2;
                        this.fillRect(-w / 2, -len / 2, w, len);
                        this.fillRect(-len / 2, -w / 2, len, w);
                    }
                    this.restore();
                    dbg.ribbon++;
                }
            } else if (body && body.r * scale < minCandyR) dbg.smallRadius++;
            else { dbg.notBody++; dbg.lastReject =
                `${style} pts=${pts.length} body=${!!body} r=${(rMax * scale).toFixed(1)}` +
                ` round=${rMax ? (rMin / rMax).toFixed(2) : "-"} polyShape=${polygonShape}`; }
        } catch { /* never break WASM rendering for a skin */ }
        return result;
    };
    // Circular tank bodies never showed candy while polygon bodies
    // (octagon summoners, Decade decagon -- separate addon entities
    // filled live every frame) did. The WASM client blits cached
    // entity sprites via contextDrawCanvas -> drawImage(canvas,0,0)
    // under a scale transform, so a round body may reach the screen
    // as a sprite blit whose fill happened on an offscreen cache
    // (possibly before the seasonal toggle), never as a live arc
    // fill on the main canvas.
    //
    // Size/aspect alone cannot tell a tank sprite from a nickname
    // or trap sprite (all can blit near-square at tank-like size --
    // the swirl landed on nicknames, then on traps), so candidate
    // blits are classified by sampling the SOURCE pixels:
    //   tank: large filled area, body/team/grey-barrel colours,
    //         opaque centre, bbox mostly filled (circle+barrel),
    //         left/right and top/bottom halves roughly balanced
    //         (a barrel adds only moderate asymmetry);
    //   nickname: mostly transparent, white text + black outline
    //         (textLike pixels dominate, coverage/bbox-fill low);
    //   trap: triangular/star -- bbox fill low (star) and/or
    //         halves strongly unbalanced (triangle pointing any
    //         way unbalances left/right or top/bottom).
    // Sampling downscales the source rect to 32x32 on a scratch
    // canvas; verdicts are cached in a WeakMap keyed by the source
    // canvas + source rect, guarded by a pixel fingerprint because
    // the WASM context pool can redraw a canvas with new content.
    // Sampling failure fails CLOSED (no candy), so a nickname can
    // never get a swirl just because its pixels were unreadable.
    const spriteCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
    let sampleCanvas = null, sampleCtx = null;
    const classifySprite = (img, sx, sy, sw, sh) => {
        // Preserve source aspect: real tank sprites are WIDE
        // (147x62 body+barrel, debug 2026-12-17), and squashing
        // them to 32x32 distorted every statistic -- the normal
        // blue/red tank measured cov=0.41 bboxFill=0.74 bal=0.59
        // body=0.61 text=0.38 centre=0.94 ring=0.86/0.40 and was
        // rejected only by textRatio<=0.3 (black body/barrel
        // borders count as textLike); skin appeared only when
        // hit/dead, when the flash recolour changed the ratios.
        const MAXS = 64;
        let W = MAXS, H = MAXS;
        if (sw >= sh) H = Math.max(16, Math.round(MAXS * sh / sw));
        else W = Math.max(16, Math.round(MAXS * sw / sh));
        if (!sampleCanvas) {
            if (typeof document === "undefined") return null;
            sampleCanvas = document.createElement("canvas");
            sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
            if (!sampleCtx) return null;
        }
        if (sampleCanvas.width !== W) sampleCanvas.width = W;
        if (sampleCanvas.height !== H) sampleCanvas.height = H;
        sampleCtx.clearRect(0, 0, W, H);
        origDrawImage.call(sampleCtx, img, sx, sy, sw, sh, 0, 0, W, H);
        const data = sampleCtx.getImageData(0, 0, W, H).data;
        let fp = 0;
        for (let i = 0; i < data.length; i += 16)
            fp = (fp * 31 + data[i] + data[i + 3] * 7) >>> 0;
        const key = `${sx},${sy},${sw},${sh}`;
        let perImg = spriteCache?.get(img);
        const hit = perImg?.get(key);
        if (hit && hit.fp === fp) return hit;
        let opaque = 0, bodyish = 0, textLike = 0;
        let minX = W, maxX = -1, minY = H, maxY = -1;
        const mask = new Uint8Array(W * H);
        const bodyMask = new Uint8Array(W * H);
        const textMask = new Uint8Array(W * H);
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
            if (a <= 96) continue;
            opaque++;
            mask[y * W + x] = 1;
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
            const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
            if (mx - mn > 40 || (mx - mn <= 24 && mn >= 60 && mx <= 215)) {
                bodyish++; bodyMask[y * W + x] = 1;
            }
            if ((r > 235 && g > 235 && b > 235) || (r < 45 && g < 45 && b < 45)) {
                textLike++; textMask[y * W + x] = 1;
            }
        }
        const coverage = opaque / (W * H);
        const bboxW = maxX >= minX ? maxX - minX + 1 : 0;
        const bboxH = maxY >= minY ? maxY - minY + 1 : 0;
        const bboxFill = bboxW && bboxH ? opaque / (bboxW * bboxH) : 0;
        let left = 0, right = 0, top = 0, bottom = 0, centre = 0, centreN = 0;
        if (bboxW && bboxH) {
            const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
            for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
                if (Math.abs(x - midX) <= bboxW * 0.125 &&
                        Math.abs(y - midY) <= bboxH * 0.125) {
                    centreN++;
                    if (mask[y * W + x]) centre++;
                }
                if (!mask[y * W + x]) continue;
                if (x < midX) left++; else right++;
                if (y < midY) top++; else bottom++;
            }
        }
        const balance = opaque
            ? Math.min(left, right) / Math.max(left, right, 1) *
              Math.min(top, bottom) / Math.max(top, bottom, 1)
            : 0;
        // Locate the body circle, not the sprite centre: in a wide
        // body+barrel sprite the longest opaque COLUMN run is the
        // body diameter (barrel columns are only barrel-width
        // tall); in a tall sprite the longest ROW run is. Columns
        // whose run is near that maximum sit through the body, so
        // their median x is the body centre x and that column's
        // run midpoint is centre y (mirrored for rows).
        const colRun = [], rowRun = [];
        for (let x = 0; x < W; x++) {
            let best = 0, bestStart = 0, run = 0, start = 0;
            for (let y = 0; y <= H; y++) {
                if (y < H && mask[y * W + x]) { if (!run) start = y; run++; }
                else { if (run > best) { best = run; bestStart = start; } run = 0; }
            }
            colRun.push({ len: best, start: bestStart });
        }
        for (let y = 0; y < H; y++) {
            let best = 0, bestStart = 0, run = 0, start = 0;
            for (let x = 0; x <= W; x++) {
                if (x < W && mask[y * W + x]) { if (!run) start = x; run++; }
                else { if (run > best) { best = run; bestStart = start; } run = 0; }
            }
            rowRun.push({ len: best, start: bestStart });
        }
        const maxCol = Math.max(0, ...colRun.map(c => c.len));
        const maxRow = Math.max(0, ...rowRun.map(c => c.len));
        let bodyCx = W / 2, bodyCy = H / 2, bodyD = 0;
        if (maxCol && maxCol <= maxRow) {
            bodyD = maxCol;
            const cols = [];
            for (let x = 0; x < W; x++) if (colRun[x].len >= bodyD * 0.92) cols.push(x);
            bodyCx = cols[Math.floor(cols.length / 2)] ?? W / 2;
            const run = colRun[Math.round(bodyCx)];
            bodyCy = run.start + run.len / 2 - 0.5;
        } else if (maxRow) {
            bodyD = maxRow;
            const rows = [];
            for (let y = 0; y < H; y++) if (rowRun[y].len >= bodyD * 0.92) rows.push(y);
            bodyCy = rows[Math.floor(rows.length / 2)] ?? H / 2;
            const run = rowRun[Math.round(bodyCy)];
            bodyCx = run.start + run.len / 2 - 0.5;
        }
        const bodyR = bodyD / 2;
        // Validate the located disc: a tank body fills it with
        // body/barrel colours in every direction; a nickname's
        // glyphs and a trap's triangle/star leave much of the
        // disc empty even though their bbox stats can look tanky.
        let discN = 0, discOpaque = 0, discBody = 0, discText = 0;
        const sectorHit = new Array(12).fill(0), sectorN = new Array(12).fill(0);
        if (bodyR > 2) {
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
                const d = Math.hypot(x - bodyCx, y - bodyCy);
                if (d <= bodyR * 0.92) {
                    discN++;
                    if (mask[y * W + x]) discOpaque++;
                    if (bodyMask[y * W + x]) discBody++;
                    if (textMask[y * W + x]) discText++;
                }
                if (d >= bodyR * 0.66 && d <= bodyR * 0.92) {
                    let sector = Math.floor((Math.atan2(y - bodyCy, x - bodyCx) +
                        Math.PI) / (Math.PI * 2) * 12);
                    if (sector > 11) sector = 11;
                    sectorN[sector]++;
                    if (mask[y * W + x]) sectorHit[sector]++;
                }
            }
        }
        let ringMin = 1, ringHit = 0, ringN = 0;
        for (let s2 = 0; s2 < 12; s2++) {
            ringHit += sectorHit[s2]; ringN += sectorN[s2];
            if (sectorN[s2] >= 3) ringMin = Math.min(ringMin, sectorHit[s2] / sectorN[s2]);
        }
        const stats = {
            coverage, bboxFill, balance,
            bodyRatio: opaque ? bodyish / opaque : 0,
            textRatio: opaque ? textLike / opaque : 0,
            centreRatio: centreN ? centre / centreN : 0,
            ringMin, ringFrac: ringN ? ringHit / ringN : 0,
            bboxW: bboxW / W, bboxH: bboxH / H,
            discFill: discN ? discOpaque / discN : 0,
            discBody: discN ? discBody / discN : 0,
            discText: discN ? discText / discN : 0,
            bodyDFrac: bodyD / Math.max(1, Math.min(W, H))
        };
        // Thresholds anchored on the real rejected tank
        // (cov .41 bboxFill .74 bal .59 body .61 text .38
        // centre .94 ring .86/.40): textRatio is NOT a hard gate
        // at 0.3 -- borders inflate it. Nickname/head-score text
        // is excluded by discFill/discBody (glyphs do not fill a
        // disc with body colours), traps by discFill/ring.
        const verdict = coverage >= 0.14 && bboxFill >= 0.42 &&
            balance >= 0.20 && stats.bodyRatio >= 0.50 &&
            stats.textRatio <= 0.48 && stats.centreRatio >= 0.45 &&
            stats.discFill >= 0.82 && stats.discBody >= 0.48 &&
            stats.discText <= 0.48 && stats.ringFrac >= 0.70 &&
            stats.ringMin >= 0.30 && stats.bodyDFrac >= 0.42;
        const entry = { fp, verdict, stats, body: {
            u: (bodyCx + 0.5) / W, v: (bodyCy + 0.5) / H,
            ru: bodyR / W, rv: bodyR / H
        } };
        if (spriteCache) {
            if (!perImg) { perImg = new Map(); spriteCache.set(img, perImg); }
            if (perImg.size > 8) perImg.clear();
            perImg.set(key, entry);
        }
        return entry;
    };
    if (origDrawImage) proto.drawImage = function (...a) {
        const result = origDrawImage.apply(this, a);
        if (!on()) return result;
        // Server candy discs replaced sprite candy; keep diagnostics
        // counting forms but never paint swirls on sprites again
        // (that is what landed on nicknames/traps/menu buttons).
        if (!dbgOn) return result;
        const skip = reason => {
            dbg.spriteSkip[reason] = (dbg.spriteSkip[reason] || 0) + 1;
            return result;
        };
        try {
            const img = a[0];
            const iw = img?.width || 0, ih = img?.height || 0;
            let sx = 0, sy = 0, sw = iw, sh = ih;
            let dx = 0, dy = 0, dw = iw, dh = ih;
            if (a.length === 3) { dx = a[1]; dy = a[2]; }
            else if (a.length === 5) { dx = a[1]; dy = a[2]; dw = a[3]; dh = a[4]; }
            else if (a.length === 9) {
                sx = a[1]; sy = a[2]; sw = a[3]; sh = a[4];
                dx = a[5]; dy = a[6]; dw = a[7]; dh = a[8];
            }
            let scale = 1, scaleY = 1, t = null;
            try { t = this.getTransform(); scale = Math.hypot(t.a, t.b) || 1; scaleY = Math.hypot(t.c, t.d) || scale; } catch { /* old canvas */ }
            const screenD = Math.abs(dw) * scale;
            const screenDh = Math.abs(dh) * scaleY;
            // Record EVERY form before filtering (debug): the WASM
            // helpers emit only 3-arg contextDrawCanvas(canvas,0,0)
            // under a transform and 9-arg unit-dest (0,0,1,1) blits,
            // so argc + source/dest/screen sizes identify the tank.
            if (dbgOn) {
                const destW = this.canvas?.width || 0, destH = this.canvas?.height || 0;
                const inDoc = typeof document !== "undefined" &&
                    this.canvas && document.contains(this.canvas);
                const key = `${a.length}arg ${iw}x${ih}->${Math.round(dw)}x${Math.round(dh)}`;
                dbg.drawImages[key] = (dbg.drawImages[key] || 0) + 1;
                dbg.drawExamples[key] =
                    `scr=${Math.round(screenD)}x${Math.round(screenDh)} a=${this.globalAlpha.toFixed(2)} ` +
                    `dest=${destW}x${destH}${inDoc ? "/doc" : "/off"} scale=${scale.toFixed(2)}/${scaleY.toFixed(2)}`;
            }
            if (this.globalAlpha < 0.5) return skip("alpha");
            if (!iw || !ih) return skip("noSize");
            if (a.length !== 3 && a.length !== 5 && a.length !== 9)
                return skip("argc");
            if (!inGame()) return skip("notInGame");
            const aspect = Math.abs(dw / dh);
            // 9-arg unit-dest blits have dw=dh=1; their real aspect
            // is the transform's scale/scaleY, not dw/dh.
            const realAspect = aspect * scale / scaleY;
            if (realAspect < 0.30 || realAspect > 3.2) return skip("aspect");
            const canvasMin = Math.min(this.canvas?.width || 0, this.canvas?.height || 0);
            const minD = Math.max(8, canvasMin * 0.028);
            if (Math.max(screenD, screenDh) < minD * 1.4) return skip("tooSmall");
            if (Math.min(screenD, screenDh) < minD * 0.5) return skip("tooThin");
            if (Math.max(screenD, screenDh) > canvasMin * 0.8) return skip("tooBig");
            // NOT document.contains(dest): the scene is rendered to
            // an OFFSCREEN canvas and blitted to the main canvas
            // (contextDrawFullCanvas), so tank sprites land on the
            // offscreen scene canvas -- requiring the visible canvas
            // rejected every real tank while lobby buttons, drawn
            // straight onto the main canvas, passed and got candy.
            // Accept main-sized dest canvases (main or scene), reject
            // small cache-composition canvases (sprite-sized), where
            // candy would bake in and then double-draw on the blit.
            const main = typeof document !== "undefined"
                ? document.getElementById("canvas") : null;
            if (main && this.canvas && this.canvas !== main &&
                    (this.canvas.width < main.width * 0.5 ||
                     this.canvas.height < main.height * 0.5))
                return skip("cacheDest");
            if (img === this.canvas) return skip("selfBlit");
            return skip("serverCandy");
            // Pixel classification: tank sprite only, never nickname
            // text or trap sprites (see classifySprite above).
            let cls = null;
            try { cls = classifySprite(img, sx, sy, sw, sh); }
            catch (e) { dbg.candyError = String(e?.message || e); }
            if (cls) dbg.lastSprite =
                `${cls.verdict ? "tank" : "reject"} cov=${cls.stats.coverage.toFixed(2)} ` +
                `bboxFill=${cls.stats.bboxFill.toFixed(2)} bal=${cls.stats.balance.toFixed(2)} ` +
                `body=${cls.stats.bodyRatio.toFixed(2)} text=${cls.stats.textRatio.toFixed(2)} ` +
                `centre=${cls.stats.centreRatio.toFixed(2)} ring=${cls.stats.ringFrac.toFixed(2)}/${cls.stats.ringMin.toFixed(2)} ` +
                `disc=${cls.stats.discFill.toFixed(2)}/${cls.stats.discBody.toFixed(2)} bodyUV=${cls.body.u.toFixed(2)},${cls.body.v.toFixed(2)}`;
            if (!cls?.verdict) { dbg.spriteReject++; return result; }
            // Swirl centred on the BODY circle located in the
            // sprite pixels, not the sprite centre (wide sprite:
            // body sits left of centre, barrel to the right).
            const cx = dx + cls.body.u * dw, cy = dy + cls.body.v * dh;
            const rx = cls.body.ru * Math.abs(dw), ry = cls.body.rv * Math.abs(dh);
            if (Math.min(rx * scale, ry * scaleY) * 2 < minD) {
                dbg.spriteReject++; return result;
            }
            dbg.spriteAccept++;
            const tt = t || { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
            const variant = assignCandyVariant(
                tt.a * cx + tt.c * cy + tt.e,
                tt.b * cx + tt.d * cy + tt.f,
                (rx * scale + ry * scaleY) / 2);
            drawCandy(this, { x: cx, y: cy, r: (rx + ry) / 2, rx, ry },
                null, false, variant);
            dbg.bodyDetected++;
            dbg.lastBody = `sprite ${a.length}arg ${iw}x${ih} screenD=${screenD.toFixed(1)} ` +
                `body=${cx.toFixed(0)},${cy.toFixed(0)} r=${rx.toFixed(0)}x${ry.toFixed(0)} ` +
                `dest=${this.canvas?.width || 0}x${this.canvas?.height || 0}`;
        } catch (e) { dbg.candyError = String(e?.message || e); }
        return result;
    };
})();

// Format leaderboard scores with two decimals (1.0m -> 1.00m).
// Rule (user-specified): 1005000 -> 1.00m, 1005001 -> 1.01m, i.e.
// round to 2 decimals of millions with exact halves staying down.
// The WASM text alone ("1.0m") cannot distinguish those, so the raw
// scoreboard scores arrive via render-state (window.__scoreboardScores,
// plus own score in window.__ownScore) and are matched by the player
// name in the drawn text. Standalone score text (above a tank, e.g.
// just "1.1m" with no name) cannot match by name: use own score when
// it fits, otherwise the live player score (window.__playerScores,
// refreshed every render tick) nearest the displayed value -- never
// the pad fallback when a candidate exists, since padding "1.1m" ->
// "1.10m" is wrong for e.g. a real 1.06m (WASM rounds 1.06m to
// "1.1m"). The scoreboard snapshot must NOT be used for above-tank
// text: it used to refresh only once per second, so right after a
// boss kill (0.99m -> 1.02m) the stale 990k entry still rounds to
// "1.0" and the tank showed 0.99m while the leaderboard already said
// 1.02m. The server now updates the scoreboard every tick and
// leaderboard text prefers the live player list (see formatScore),
// so leaderboard XP syncs immediately past 1.00m; the snapshot is
// only the fallback for name matching there. Name-matched scores
// are never hard-gated on the WASM text's 0.1m bucket: AC-form XP
// jumps (boss/shiny hexagon) cross buckets before the WASM
// leaderboard text catches up, and gating froze the row at the
// pad fallback ("1.00m"). Fallback when no raw score matches:
// append the extra "0" as before.
// The extra digit makes the string wider than the slot the WASM client
// measured/positioned for "1.0m", which clipped the trailing "m".
// Shrink the font just enough that the rewritten text occupies the
// exact width of the original, so the full "1.00m" fits in place.
(function () {
    const formatMillions = score => {
        // Exact boundary: display increments the moment the score
        // passes x.x5000 (1005000 -> 1.00m, 1005001 -> 1.01m,
        // 1285000 -> 1.28m, 1285001 -> 1.29m). Written this way the
        // boundary values are exact integers after division, so no
        // epsilon is needed -- the old "- 1e-9" could suppress the
        // increment for a fractional score just past the boundary.
        const units = Math.ceil((score - 5000) / 10000);
        return `${(units / 100).toFixed(2)}m`;
    };
    const approxMatches = (score, int, dec) => {
        // WASM rounds to 1 decimal (1.06m draws as "1.1m"), it does not
        // truncate. Accepting trunc matches too widened "1.1m" to
        // 1.05m-1.19m, so unrelated entries (e.g. 1.19m, drawn "1.2m")
        // polluted the candidate list and forced the pad fallback.
        // Also require >= 1m: WASM only uses the "m" suffix at/above
        // 1,000,000 (990k draws as "990.0k"), so a sub-1m raw score can
        // never be the source of "1.0m" text -- it is a stale snapshot
        // from before the kill that crossed 1m.
        // Numeric bucket, not toFixed: JS toFixed and the WASM
        // client's printf disagree on exact halves (1.25 -> "1.3"
        // in JS, "1.2" with round-half-even), which rejected the
        // true score at bucket boundaries. +-50k is exactly the
        // 1-decimal rounding bucket; the old trunc acceptance
        // widened it to +100k and polluted candidates.
        const shown = parseFloat(`${int}.${dec}`) * 1e6;
        return score >= 1e6 && (Math.abs(score - shown) <= 50000 || Math.abs(score - (shown - 100000)) <= 50000); // +100k offset flip (see UpcreateCompiler displayScore)
    };
    // Exact source for above-tank scores: WASM draws the tank name, then
    // the standalone score right below it in the same frame. Remember the
    // last drawn known player name + screen point; a standalone score
    // near/below it belongs to that player. Score-value-only matching
    // picked the candidate nearest "1.2m" (e.g. another 1.195m player ->
    // "1.20m") over the real 1.18m Arena Closer under the text.
    let lastNameDraw = null;
    // Every known-name draw this frame (name + point + time). WASM may
    // draw a leaderboard row's name and score as SEPARATE fillText
    // calls ("Arena Closer" then "- 1.0m"), and it animates/counts the
    // displayed score toward the real value, so any score text that
    // fails exact name matching falls back to padding the animated
    // WASM value -- which lags seconds behind after an AC XP jump
    // ("wait a bit and it updates"). Tracking all recent name draws
    // lets score text match the name drawn on the same row (leaderboard)
    // or right above it (above-tank), bypassing the WASM animation.
    const recentNameDraws = [];
    // Render-state scores are only "live" while the stream is fresh;
    // a stalled socket must not freeze an old exact value on screen.
    // Freshness accepts either source: the paired render-state socket
    // OR the HTTP /api/scores poll below. The poll is the robust path:
    // render-state pairing fails in production when the 30s token
    // expires in the menu and reconnect binding is ambiguous (two
    // windows, one IP), which left formatting on the pad fallback
    // ("1.3m" -> "1.30m", updating only every 100k).
    const scoresFresh = () => performance.now()
        - Math.max(window.__renderStateAt || 0, window.__scoresAt || 0) < 1500;
    const livePlayers = () => (scoresFresh()
        && Array.isArray(window.__playerScores)) ? window.__playerScores : [];
    const liveScoreboard = () => (scoresFresh()
        && Array.isArray(window.__scoreboardScores)) ? window.__scoreboardScores : [];
    const knownNames = () => {
        const names = new Set();
        for (const list of [window.__playerScores, window.__scoreboardScores])
            if (Array.isArray(list)) for (const e of list) if (e?.name) names.add(e.name.trim());
        if (window.__ownName) names.add(window.__ownName.trim());
        return names;
    };
    const formatScore = (text, point) => {
        if (typeof text !== "string" || !/\d\.\dm\b/.test(text)) return text;
        return text.replace(/(\d+)\.(\d)m\b/g, (match, int, dec) => {
            const entries = liveScoreboard()
                .filter(e => e && typeof e.score === "number" && approxMatches(e.score, int, dec));
            // Leaderboard text ("Name - 1.0m"): prefer the live player
            // score over the scoreboard snapshot. The snapshot now
            // refreshes every server tick, but it and the WASM text
            // travel on different sockets (game vs render-state), so
            // their arrival order is not guaranteed; the live list is
            // the same realtime source the above-tank text uses, which
            // keeps leaderboard and above-tank XP in sync past 1.00m.
            // The name in the text is an exact identity match, so the
            // 0.1m bucket must NOT hard-gate it: Arena Closer form
            // gains XP in huge jumps (boss 30k, shiny hexagon 150k),
            // so the live score crosses into the next bucket long
            // before the WASM leaderboard text (drawn from the game
            // socket, possibly interpolated) catches up. Gating on
            // the bucket rejected the live score, the snapshot entry
            // (same live value) failed the same check, and the row
            // fell through to the pad fallback -- stuck at "1.00m"
            // while the tank above already showed the real score.
            // Bucket match is only a preference for telling same-name
            // players apart; with no bucket match, take the
            // name-matched score nearest the displayed value.
            const pickByName = candidates => {
                const named = candidates.filter(e => e && e.name
                    && text.includes(e.name.trim()) && typeof e.score === "number"
                    && e.score >= 1e6);
                if (named.length === 0) return null;
                const inBucket = named.filter(e => approxMatches(e.score, int, dec));
                if (inBucket.length > 0) return inBucket[0].score;
                const shown = parseFloat(`${int}.${dec}`) * 1e6;
                return named.reduce((best, e) =>
                    Math.abs(e.score - shown) < Math.abs(best.score - shown) ? e : best).score;
            };
            if (!/^\s*\d+\.\dm\s*$/.test(text)) {
                const liveScore = pickByName(livePlayers());
                if (liveScore !== null) return formatMillions(liveScore);
                // No live list yet: snapshot by name, same no-hard-gate
                // rule (snapshot values are current server scores).
                const snapshotScore = pickByName(liveScoreboard());
                if (snapshotScore !== null) return formatMillions(snapshotScore);
            }
            if (/^\s*\d+\.\dm\s*$/.test(text) && lastNameDraw
                && performance.now() - lastNameDraw.at < 100
                && (!point || !lastNameDraw.point
                    || (Math.abs(point.x - lastNameDraw.point.x) < 200
                        && point.y >= lastNameDraw.point.y - 20
                        && point.y - lastNameDraw.point.y < 200))) {
                // Same no-hard-bucket-gate rule as the leaderboard:
                // the name drawn right above this score is an exact
                // identity, and AC-form XP jumps cross buckets before
                // the WASM text catches up. Bucket match only breaks
                // ties between same-name players.
                const named = livePlayers()
                    .filter(e => e && e.name && e.name.trim() === lastNameDraw.name
                        && typeof e.score === "number" && e.score >= 1e6);
                if (named.length > 0) {
                    const inBucket = named.filter(e => approxMatches(e.score, int, dec));
                    const pool = inBucket.length > 0 ? inBucket : named;
                    const shown = parseFloat(`${int}.${dec}`) * 1e6;
                    return formatMillions(pool.reduce((best, e) =>
                        Math.abs(e.score - shown) < Math.abs(best.score - shown) ? e : best).score);
                }
                if (lastNameDraw.name === (window.__ownName || "").trim()
                    && typeof window.__ownScore === "number"
                    && window.__ownScore >= 1e6)
                    return formatMillions(window.__ownScore);
            }
            if (!livePlayers().some(e => e && e.name && text.includes(e.name.trim()))) {
                // Score text with no name inside it: leaderboard rows may
                // draw name and score separately ("- 1.0m" right of the
                // name, same row), above-tank score sits below the name.
                // Match the nearest recent name draw by geometry and use
                // that player's live score directly (no bucket gate --
                // the WASM text is its animated/counting value and lags
                // AC XP jumps; padding it was the remaining delay).
                const now = performance.now();
                let best = null;
                for (const d of recentNameDraws) {
                    if (now - d.at > 150) continue;
                    let dist = 0;
                    if (point && d.point) {
                        const dx = point.x - d.point.x;
                        const dy = point.y - d.point.y;
                        const sameRow = Math.abs(dy) < 30 && dx > -80 && dx < 800;
                        const belowName = dy >= -20 && dy < 250 && Math.abs(dx) < 250;
                        if (!sameRow && !belowName) continue;
                        dist = Math.abs(dx) + Math.abs(dy) * 2;
                    }
                    if (!best || dist < best.dist) best = { name: d.name, dist };
                }
                if (best) {
                    const named = livePlayers().filter(e => e && e.name && e.name.trim() === best.name
                        && typeof e.score === "number" && e.score >= 1e6);
                    if (named.length > 0) {
                        const inBucket = named.filter(e => approxMatches(e.score, int, dec));
                        const pool = inBucket.length > 0 ? inBucket : named;
                        const shown = parseFloat(`${int}.${dec}`) * 1e6;
                        return formatMillions(pool.reduce((b, e) =>
                            Math.abs(e.score - shown) < Math.abs(b.score - shown) ? e : b).score);
                    }
                    if (best.name === (window.__ownName || "").trim()
                        && typeof window.__ownScore === "number" && window.__ownScore >= 1e6
                        && scoresFresh())
                        return formatMillions(window.__ownScore);
                }
            }
            if (/^\s*\d+\.\dm\s*$/.test(text)) {
                // Standalone above-tank score: no name to match and own
                // score did not fit, so take the live player score
                // nearest the displayed value instead of padding
                // ("1.1m" -> "1.10m" hid a real 1.06m). Live scores
                // only -- the then-1s-old scoreboard snapshot produced
                // 0.99m above a tank whose leaderboard already read
                // 1.02m. Fall back to snapshot entries only when no
                // live list has arrived yet.
                const live = livePlayers()
                    .filter(e => e && typeof e.score === "number" && approxMatches(e.score, int, dec));
                const pool = live.length > 0 ? live : entries;
                if (pool.length > 0) {
                    const shown = parseFloat(`${int}.${dec}`) * 1e6;
                    const nearest = pool.reduce((best, e) =>
                        Math.abs(e.score - shown) < Math.abs(best.score - shown) ? e : best);
                    return formatMillions(nearest.score);
                }
            }
            if (entries.length === 1) return formatMillions(entries[0].score);
            // Last resort before padding: ANY last-known raw score in
            // the displayed 0.1m bucket, even if the render stream is
            // momentarily stale (>1s) or just reconnected. Padding
            // "1.3m" -> "1.30m" for a real 1.28m is always wrong and
            // only updates every 100k; a slightly stale exact score
            // updates every 5001 (0.01m) and self-corrects on the
            // next render-state message. Own score first (above own
            // tank / own leaderboard row is the common case).
            if (typeof window.__ownScore === "number"
                && approxMatches(window.__ownScore, int, dec))
                return formatMillions(window.__ownScore);
            const stale = [...(window.__playerScores || []),
                ...(window.__scoreboardScores || [])]
                .filter(e => e && typeof e.score === "number"
                    && approxMatches(e.score, int, dec));
            if (stale.length > 0) {
                const shown = parseFloat(`${int}.${dec}`) * 1e6;
                return formatMillions(stale.reduce((best, e) =>
                    Math.abs(e.score - shown) < Math.abs(best.score - shown) ? e : best).score);
            }
            const d = window.__scoreDiag || (window.__scoreDiag = {});
            d.padFallback = (d.padFallback || 0) + 1;
            d.lastFallback = `no exact score for ${int}.${dec}m`
                + ` players=${(window.__playerScores || []).length}`
                + ` own=${window.__ownScore ?? "-"} fresh=${scoresFresh()}`;
            return `${int}.${dec}0m`;
        });
    };
    for (const method of ["fillText", "strokeText"]) {
        const original = CanvasRenderingContext2D.prototype[method];
        CanvasRenderingContext2D.prototype[method] = function (text, ...args) {
            let point = null;
            try {
                const m = this.getTransform ? this.getTransform() : null;
                const x = typeof args[0] === "number" ? args[0] : 0;
                const y = typeof args[1] === "number" ? args[1] : 0;
                point = m ? { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f } : { x, y };
            } catch { /* point stays null; name timing still applies */ }
            if (typeof text === "string" && !/\d\.\dm\b/.test(text)
                && knownNames().has(text.trim())) {
                lastNameDraw = { name: text.trim(), point, at: performance.now() };
                recentNameDraws.push(lastNameDraw);
                const cutoff = performance.now() - 200;
                while (recentNameDraws.length > 0
                    && (recentNameDraws[0].at < cutoff || recentNameDraws.length > 64))
                    recentNameDraws.shift();
            }
            const formatted = formatScore(text, point);
            // Diagnostics (?debugScores=1): count actual WASM score-text
            // draws. If exact scores update (poll top moves) but this
            // counter stops while the 0.1m string is unchanged, the
            // WASM client is blitting cached text (contextDrawCanvas)
            // and the rewrite never re-runs -- the 100k-step bug.
            // padFallback counts draws where no exact score matched.
            if (typeof text === "string" && /\d\.\dm\b/.test(text)) {
                const d = window.__scoreDiag || (window.__scoreDiag = {});
                d.scoreDraws = (d.scoreDraws || 0) + 1;
                d.lastScoreText = text.trim();
                d.lastFormatted = formatted.trim();
                d.lastScoreDrawAt = performance.now();
            }
            if (formatted === text) return original.call(this, text, ...args);
            const font = this.font;
            const sizeMatch = /(\d+(?:\.\d+)?)px/.exec(font || "");
            if (sizeMatch) {
                const originalWidth = this.measureText(text).width;
                const formattedWidth = this.measureText(formatted).width;
                if (originalWidth > 0 && formattedWidth > originalWidth) {
                    const size = parseFloat(sizeMatch[1]) * originalWidth / formattedWidth;
                    this.font = font.replace(sizeMatch[0], `${size.toFixed(2)}px`);
                }
            }
            try {
                return original.call(this, formatted, ...args);
            } finally {
                this.font = font;
            }
        };
    }
})();

// Exact-score HTTP poll (robust fallback / primary source): fetch raw
// player + scoreboard scores for the current gamemode every 200ms.
// No token, no pairing, no same-IP ambiguity -- the failure modes that
// starved the formatter in production and froze >=1m text at x.x0m
// (100k steps). window.__scoreMode is set in createWebSocket; before
// that (menu) the server merges all arenas, which is harmless.
// Diagnostics: window.__scoreDiag always; add ?debugScores=1 to the
// URL for a small on-screen readout (poll ok/fail, mode, player
// count, top exact score, render-state age) for screenshots.
window.__scoreDiag = { polls: 0, ok: 0, fail: 0, mode: "", players: 0, top: null, lastError: "" };
(function pollScores() {
    const debug = /[?&]debugScores=1\b/.test(location.search);
    let overlay = null;
    if (debug) {
        // Boundary test keys (debugScores only, sandbox set-score):
        // 6=1004990 7=1005010 8=1015000 9=1015010 0=1093105.
        // In-page fetch so the game tab stays focused (tab-switching
        // pauses rAF and the WASM score animation, faking a delay).
        const testScores = { 6: 1004990, 7: 1005010, 8: 1015000, 9: 1015010, 0: 1093105 };
        window.addEventListener("keydown", e => {
            const score = testScores[e.key];
            if (!score) return;
            const name = encodeURIComponent((window.__ownName || "Arena Closer").trim());
            fetch(`/api/set-score?mode=sandbox&name=${name}&score=${score}`, { cache: "no-store" }).catch(() => {});
        });
        overlay = document.createElement("div");
        overlay.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:9999;"
            + "background:rgba(0,0,0,.65);color:#fff;font:12px monospace;"
            + "padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre";
        document.body.appendChild(overlay);
    }
    const tick = async () => {
        const mode = window.__scoreMode || "";
        try {
            const res = await fetch(`/api/scores?mode=${encodeURIComponent(mode)}`,
                { cache: "no-store" });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            if (Array.isArray(data.players)) window.__playerScores = data.players;
            if (Array.isArray(data.scoreboard)) window.__scoreboardScores = data.scoreboard;
            window.__scoresAt = performance.now();
            // Own exact score from the poll when identity is known and
            // unambiguous (render-state normally supplies both).
            if (window.__ownName && Array.isArray(data.players)) {
                const mine = data.players.filter(p => p.name && p.name.trim() === window.__ownName.trim());
                if (mine.length === 1) window.__ownScore = mine[0].score;
            }
            const d = window.__scoreDiag;
            d.polls++; d.ok++; d.mode = data.mode || mode;
            d.players = data.players?.length || 0;
            d.top = data.players?.[0] ? `${data.players[0].name} ${Math.floor(data.players[0].score)}` : null;
            d.lastError = "";
        } catch (e) {
            const d = window.__scoreDiag;
            d.polls++; d.fail++; d.lastError = String(e?.message || e);
        }
        if (overlay) {
            const d = window.__scoreDiag;
            const renderAge = window.__renderStateAt
                ? `${Math.round(performance.now() - window.__renderStateAt)}ms` : "never";
            const drawAge = d.lastScoreDrawAt
                ? `${Math.round(performance.now() - d.lastScoreDrawAt)}ms` : "never";
            overlay.textContent = `scores poll ok ${d.ok}/${d.polls} mode=${d.mode || "-"}`
                + ` players=${d.players}\ntop=${d.top || "-"} renderAge=${renderAge}`
                + `\nscoreDraws=${d.scoreDraws || 0} pad=${d.padFallback || 0}`
                + ` last=${d.lastScoreText || "-"}->${d.lastFormatted || "-"} drawAge=${drawAge}`
                + (d.lastError ? `\nerr=${d.lastError}` : "");
        }
        setTimeout(tick, 200);
    };
    tick();
})();

// Blender upgrade icon: "blender" preAddon has no WASM builtin addon id and
// was missing from CUSTOM_ADDONS (config.js), so ADDON_MAP["blender"] was
// undefined -> tankdef preAddon 0 -> icon drew a plain circle. Register a
// custom addon here (config.js loads before loader.js; local config.js must
// not be pushed over the live one) drawing the same 3 grey squares as the
// server BlenderAddon: sides 4, diameter = 90% of body diameter,
// Color.Border (0), no border, angles from Blender.svg. The loader
// auto-assigns ADDON_MAP["blender"] a
// WASM table index for every CUSTOM_ADDONS key.
if (typeof CUSTOM_ADDONS !== "undefined") {
    CUSTOM_ADDONS.blender = entity => {
        if (!(entity instanceof $Entity)) return;
        const size = (entity.physicsData.size || 50) * 0.9;
        // Slightly smaller than the body (90%), no border at all.
        for (const angle of [2.5, 3.5471975803375244, 4.59439516067505]) {
            const square = entity.createChild(false);
            square.defaults();
            square.physicsData.sides = 4;
            square.physicsData.size = size;
            square.positionData.angle = angle;
            square.styleData.color = 0; // Color.Border (dark grey)
            square.styleData.borderWidth = 0;
            square.styleData.showsAboveParent = false;
        }
    };
}

// Auto 7 icon: "auto7" postAddon has no WASM builtin id and was
// missing from CUSTOM_ADDONS, so leaderboard / death / upgrade icons
// drew a plain circle. Draw 7 mini turrets with the config.js auto2
// geometry (socket 25 at distance 40 = 0.8 * body 50, barrel 55 x
// 29.4), matching the server AutoTurretMiniDefinition.
if (typeof CUSTOM_ADDONS !== "undefined") {
    CUSTOM_ADDONS.auto7 = entity => {
        if (!(entity instanceof $Entity)) return;
        const rotator = entity.createChild(false);
        rotator.defaults();
        rotator.physicsData.size = 5;
        rotator.positionData.angle = 0.01;
        rotator.positionData.isAngleAbsolute = true;
        rotator.styleData.isVisible = false;
        const count = 7;
        for (let i = 0; i < count; ++i) {
            const socket = rotator.createChild(false);
            socket.defaults();
            socket.positionData.angle = i * Math.PI * 2 / count;
            socket.positionData.x = Math.cos(socket.positionData.angle) * 40;
            socket.positionData.y = Math.sin(socket.positionData.angle) * 40;
            socket.physicsData.size = 25;
            socket.styleData.color = 1; // Color.Barrel
            const barrel = socket.createChild(true);
            barrel.defaults();
            barrel.physicsData.size = 55;
            barrel.physicsData.sides = 2;
            barrel.physicsData.width = 0.7 * 42;
            barrel.positionData.angle = 0;
            barrel.positionData.x = barrel.physicsData.size / 2;
            barrel.positionData.y = 0;
            barrel.styleData.color = 1;
        }
    };
}

// Auto 6 icon: Auto 5 ring + centered auto turret. Same geometry
// as auto7 above, count 5 plus one center socket/barrel.
if (typeof CUSTOM_ADDONS !== "undefined") {
    CUSTOM_ADDONS.auto6 = entity => {
        if (!(entity instanceof $Entity)) return;
        const rotator = entity.createChild(false);
        rotator.defaults();
        rotator.physicsData.size = 5;
        rotator.positionData.angle = 0.01;
        rotator.positionData.isAngleAbsolute = true;
        rotator.styleData.isVisible = false;
        const count = 5;
        for (let i = 0; i <= count; ++i) {
            const center = i === count;
            // Center turret hangs off the body directly (not the
            // invisible rotator) and above the parent, or the body
            // fill covers it in the icon.
            const socket = (center ? entity : rotator).createChild(false);
            socket.defaults();
            socket.positionData.angle = center ? 0 : i * Math.PI * 2 / count;
            socket.positionData.x = center ? 0 : Math.cos(socket.positionData.angle) * 40;
            socket.positionData.y = center ? 0 : Math.sin(socket.positionData.angle) * 40;
            socket.physicsData.size = 25;
            socket.styleData.color = 1;
            if (center) socket.styleData.showsAboveParent = true;
            const barrel = socket.createChild(true);
            barrel.defaults();
            barrel.physicsData.size = 55;
            barrel.physicsData.sides = 2;
            barrel.physicsData.width = 0.7 * 42;
            barrel.positionData.angle = 0;
            barrel.positionData.x = barrel.physicsData.size / 2;
            barrel.positionData.y = 0;
            // Center barrel stays UNDER its socket circle (only
            // the part past the circle shows), like a real auto
            // turret; the socket is the part above the body.
            barrel.styleData.color = 1;
        }
    };
}

// Cyclone icon: "cyclonesquare" postAddon has no WASM builtin id.
// Draw the center grey square from Cyclone.svg shrunk to 0.8x
// (circumradius ~15.9, absolute icon size like the decadeturret
// addon) above the body, rotated +45 degrees from flat-edge;
// barrel comes from the tankdef struct as before.
if (typeof CUSTOM_ADDONS !== "undefined") {
    CUSTOM_ADDONS.cyclonesquare = entity => {
        if (!(entity instanceof $Entity)) return;
        const square = entity.createChild(false);
        square.defaults();
        square.physicsData.sides = 4;
        square.physicsData.size = 15.9;
        square.positionData.angle = Math.PI / 2;
        square.styleData.color = 1; // Color.Barrel (grey)
        square.styleData.borderWidth = 7.5;
        square.styleData.showsAboveParent = true;
    };
}

// Automator / Resurrector / Battalion icon: "rotatedoctagon" postAddon has no
// WASM builtin id. The tankdef struct has no sides field for an
// octagon (only square / 16-gon flags), so icons drew a circle.
// Draw the octagon over the icon body at the pack body angle
// (22.5 degrees, edge/vertex swapped vs vertex-forward), absolute
// icon size: circumradius 50 / cos(22.5deg) = 54.1 so the apothem
// equals the icon body radius 50 and covers the circle. The 0.9x
// in-game body shrink (baseSizeOverride 44.23 -> 39.81) syncs to
// icons automatically: icon body is normalized to 50 while
// writeTankDef scales icon barrels by 50 / baseSizeOverride, so
// barrels grow relative to the octagon exactly as in game. Color
// follows the icon entity (team color), barrels come from the
// tankdef struct as before.
if (typeof CUSTOM_ADDONS !== "undefined") {
    CUSTOM_ADDONS.rotatedoctagon = entity => {
        if (!(entity instanceof $Entity)) return;
        const octagon = entity.createChild(false);
        octagon.defaults();
        octagon.physicsData.sides = 8;
        octagon.physicsData.size = 54.1;
        octagon.positionData.angle = Math.PI / 8;
        octagon.styleData.color = entity.styleData.color;
        octagon.styleData.borderWidth = 7.5;
        octagon.styleData.showsAboveParent = true;
    };
}

// Decade icon: "decadeturret" postAddon (playable Sandbox Decade)
// likewise has no WASM builtin id. This callback only runs when the
// WASM builds a tank from its tankdef for UI icons (leaderboard,
// death screen, upgrade menu); in-game Decade entities come from
// server packets (sides 10, server-built turret), so nothing here
// changes in-game appearance or behavior for player or Boss.
//
// Body: the tankdef struct has no sides field (only square /
// 16-gon flags), so icons drew a plain circle. Set the icon
// entity itself to a decagon instead of overlaying a shape: the
// fill/border color stays whatever the WASM assigned the icon
// (team blue for playable, green for Boss), spawner barrels keep
// sitting on the decagon edges at their definition angles, and
// there is no second body/border to misalign.
if (typeof CUSTOM_ADDONS !== "undefined") {
    CUSTOM_ADDONS.decadeturret = entity => {
        if (!(entity instanceof $Entity)) return;
        entity.physicsData.sides = 10;
        // Use the upgrade-menu icon's absolute sizes in every
        // context, exactly like the config.js auto2 addon
        // (socket 25 / barrel 55, no entity.size scaling).
        // The upgrade icon entity is size 50, but the
        // leaderboard/death-screen icon entities are smaller
        // (~37.5): anything scaled by entity.size (turret via
        // unit, spawner barrels via the tankdef struct, which
        // the WASM scales by entity.size / 50 when building
        // the icon) shrank a second time there while the body
        // is normalized to radius 50, leaving tiny spawner
        // tips and a turret blob. Absolute addon children are
        // not rescaled, so all three icons now match the
        // upgrade icon. Spawners are drawn here for the same
        // reason; writeTankDef zeroes Decade's struct barrels
        // so the scaled-down copies don't show underneath.
        // Spawner size/width are the definition values scaled
        // to the icon body (110 / 34 on body 67 -> 82.1 / 25.4
        // on body 50), on the decagon edges.
        for (let i = 0; i < 5; i++) {
            const angle = Math.PI / 10 + i * Math.PI * 2 / 5;
            const spawner = entity.createChild(true);
            spawner.defaults();
            spawner.physicsData.sides = 2;
            spawner.physicsData.isTrapezoid = true;
            spawner.physicsData.size = 82.1;
            spawner.physicsData.width = 25.4;
            spawner.positionData.angle = angle;
            spawner.positionData.x = Math.cos(angle) * 41.05;
            spawner.positionData.y = Math.sin(angle) * 41.05;
            spawner.styleData.color = 1; // Color.Barrel
            spawner.styleData.borderWidth = 7.5;
            spawner.styleData.showsAboveParent = false;
        }
        // Central Triple Shot turret, absolute icon sizes at
        // ~0.75 of the in-game proportion (socket 19 / center
        // 41 / sides 33 / width 22). Center barrel stays
        // longest, sides shorter.
        // Barrels sit below the circular socket: they are
        // socket children with showsAboveParent = false, so
        // they draw before (under) the socket circle, which
        // itself stays above the decagon body. Center barrel
        // is still created last, so it stays on top of the
        // side barrels, just under the socket.
        const socket = entity.createChild(false);
        socket.defaults();
        socket.physicsData.sides = 1;
        socket.physicsData.size = 19;
        socket.styleData.color = 1; // Color.Barrel
        socket.styleData.borderWidth = 7.5;
        socket.styleData.showsAboveParent = true;
        for (const angle of [-Math.PI / 8, Math.PI / 8, 0]) {
            const length = angle === 0 ? 41 : 33; // side barrels shorter
            const barrel = socket.createChild(true);
            barrel.defaults();
            barrel.physicsData.sides = 2;
            barrel.physicsData.size = length;
            barrel.physicsData.width = 22;
            barrel.positionData.angle = angle;
            barrel.positionData.x = Math.cos(angle) * (length / 2);
            barrel.positionData.y = Math.sin(angle) * (length / 2);
            barrel.styleData.color = 1; // Color.Barrel
            barrel.styleData.borderWidth = 7.5;
            barrel.styleData.showsAboveParent = false; // under socket circle
        }
    };
}

// Render State Bridge (test): fetch a one-time server-issued token early,
// before the WASM client opens its game WebSocket.
window.__renderToken = null;
window.__fetchRenderToken = () => fetch("/render-token", { cache: "no-store" })
    .then(r => r.ok ? r.json() : null)
    .then(data => { window.__renderToken = data?.token || null; })
    .catch(() => { window.__renderToken = null; });
window.__fetchRenderToken();

// make module globally accessable
window.Module = {};

// todolist
Module.todo = [];

// todo status
Module.status = null;

// is the todo list done?
Module.isRunning = false;

// has the module been aborted?
Module.isAborted = false;

// exception name
Module.exception = null;

// function index for dynamic calling of the main func
Module.mainFunc = null;

// content contexts
Module.cp5 = null;

// client input
window.input = null;

// arenas
Module.servers = null;

// colors
Module.colors = null;

// tanks
Module.tankDefinitions = null;
Module.tankDefinitionsTable = null;

// commands
Module.executeCommandFunctionIndex = null;
Module.executionCallbackMap = {};
Module.commandDefinitions = null;

// name input
Module.textInput = document.getElementById("textInput");
Module.textInputContainer = document.getElementById("textInputContainer");

// permission level is sent to client in the accept packet
Module.permissionLevel = -1;

// (polling) intervals, can be a number (ms), -1 aka never or -2 aka whenever a new connection is initiated  
Module.reloadServersInterval = -2;
Module.reloadTanksInterval = -2;
Module.reloadCommandsInterval = -2;
Module.reloadColorsInterval = -2;

// Run frames via requestAnimationFrame or setTimeout
Module.scheduler = window.requestAnimationFrame;

// abort client
Module.abort = cause => {
    Module.isAborted = true;
    Module.isRunning = false;
    throw new WebAssembly.RuntimeError(`abort(${cause})`);
};

// run ASMConst method, basically replaces a lot of "real wasm imports"
Module.runASMConst = (code, sigPtr, argbuf) => {
    const args = [];
    let char;
    argbuf >>= 2;
    while(char = Module.HEAPU8[sigPtr++]) {
        const double = char < 105;
        if(double && argbuf & 1) argbuf++;
        args.push(double ? Module.HEAPF64[argbuf++ >> 1] : Module.HEAP32[argbuf])
        ++argbuf;
    }
    return ASMConsts[ASM_CONSTS[code]].apply(null, args);
};

// initializing the looper
Module.setLoop = func => {
    if(!Module.isRunning || Module.isAborted || Module.exception === "quit") return;
    Module.mainFunc = func;
    Module.scheduler.apply(null, [Module.loop]);
};

// process todo
Module.run = async () => {
    let args = [];
    while(Module.todo.length) {
        const [func, isAsync] = Module.todo.shift();
        if(isAsync) args = await Promise.all(func(...args));
        else args = func(...args);
        console.log(`Running stage ${Module.status} done`);
    }
};

// looper, 1 animation frame = 1 main call, except for stack unwinds
Module.loop = () => {
    if(!Module.isRunning || Module.isAborted || Module.exception === "quit") return;
    switch(Module.exception) {
        case null:
            Module.exports.dynCallV(Module.mainFunc);
            return Module.scheduler.apply(null, [Module.loop]);
        case "quit":
            return;
        case "unwind":
            Module.exception = null;
            return Module.scheduler.apply(null, [Module.loop]);
    }
};

// exit runtime (no unwind, originally unwind would be catched here)
Module.exit = status => {
    Module.exception = "quit";
    Module.isRunning = false;
    throw `Stopped runtime with status ${status}`;
};

// read utf8 from memory
Module.UTF8ToString = ptr => ptr ? Decoder.decode(Module.HEAPU8.subarray(ptr, Module.HEAPU8.indexOf(0, ptr))) : "";

// i/o write used for console, not fully understood
Module.fdWrite = (stream, ptr, count, res) => {
    let out = 0;
    for(let i = 0; i < count; i++) out += Module.HEAP32[(ptr + (i * 8 + 4)) >> 2];
    Module.HEAP32[res >> 2] = out;
};

// write utf8 to memory
Module.allocateUTF8 = str => {
    if(!str) return 0;
    const encoded = Encoder.encode(str);
    const ptr = Module.exports.malloc(encoded.byteLength + 1); // stringNT aka *char[]
    if(!ptr) return;
    Module.HEAPU8.set(encoded, ptr);
    Module.HEAPU8[ptr + encoded.byteLength] = 0;
    return ptr;
};

// Refreshes UI Components
Module.loadGamemodeButtons = () => {
    const vec = new $Vector(MOD_CONFIG.memory.gamemodeButtons, "struct", 28);
    if(vec.start) vec.destroy(); // remove old arenas
    // map server response to memory struct
    vec.push(...Module.servers.map(server => ([
        { offset: 0, type: "cstr", value: server.gamemode }, 
        { offset: 12, type: "cstr", value: server.name }, 
        { offset: 24, type: "i32", value: 0 }
    ])));
    Module.rawExports.loadVectorDone(MOD_CONFIG.memory.gamemodeButtons + 12); // toggle vector memory guard
};

// Refreshes UI Components
Module.loadChangelog = (changelog) => {
    const vec = new $Vector(MOD_CONFIG.memory.changelog, "cstr", 12);
    if(vec.start) vec.destroy(); // remove old changelog
    vec.push(...(changelog || CHANGELOG)); // either load custom or default
    $(MOD_CONFIG.memory.changelogLoaded).i8 = 1; // not understood
};

// Replaces current colors with serverside ones
Module.loadColors = () => {
    if(!window.input || !Module.colors) return;
    for(const [idx, color] of Object.entries(Module.colors)) {
        // Per-client Christmas gift palette for XP shapes (see top).
        const seasonal = window.__seasonalEffect === "christmas"
            ? window.__christmasPalette?.[idx] : undefined;
        window.input.execute(`net_replace_color ${idx} ${seasonal ?? color}`);
    }
};

// Ignore Hashtable, instead read from custom table
Module.getTankDefinition = tankId => {
    if(!Module.tankDefinitions) return 0;
    if(!Module.tankDefinitionsTable) Module.loadTankDefinitions(); // load tankdefs dynmically when requested
    if(!Module.tankDefinitionsTable[tankId]) return 0;
    return Module.tankDefinitionsTable[tankId] + 12; // 12 bytes for tankIds
};

Module.getCommand = cmdIdPtr => COMMANDS_LOOKUP[$(cmdIdPtr).cstr] || 0;

Module.loadTankDefinitions = () => {
    const writeTankDef = (ptr, tank) => {
        // Please note that this is not the full tank/barrel struct but just the portion needed for the client to function properly
        // The struct has no baseSizeOverride/distance fields: WASM icons
        // (leaderboard, death screen, upgrade menu) draw the body at
        // radius 50 and barrels from the center. For tanks whose real
        // body differs (Decade 67, Automator etc. 44.23), scale barrel
        // size/width/offset by 50/baseSizeOverride and fold distance
        // into size, so icon proportions match the in-game tank
        // instead of looking like an outdated definition.
        // Decade exception: its spawners are drawn by the
        // decadeturret addon callback at absolute upgrade-icon
        // sizes (see above), because struct barrels get scaled
        // by the icon entity's size / 50 when the WASM builds
        // the icon, and leaderboard/death-screen icon entities
        // are smaller than the upgrade icon's 50, shrinking
        // the spawners to tiny tips. Zero the struct barrels
        // so only the addon-drawn spawners show. Icon-only:
        // the struct is never used for in-game entities, so
        // player/Boss Decade are untouched.
        const iconScale = tank.postAddon === "decadeturret"
            ? 0
            : 50 / (tank.baseSizeOverride || 50);
        const barrels = tank.barrels ? tank.barrels.map(barrel => { // barrel fields
            return [
                { offset: 0, type: "f32", value: barrel.angle },
                { offset: 4, type: "f32", value: barrel.delay },
                { offset: 8, type: "f32", value: (barrel.size + (barrel.distance || 0)) * iconScale },
                { offset: 12, type: "f32", value: barrel.offset * iconScale },
                { offset: 16, type: "u8", value: Number(barrel.isTrapezoid) },
                { offset: 24, type: "f32", value: barrel.width * iconScale / 42 },
                { offset: 56, type: "f32", value: barrel.bullet.sizeRatio },
                { offset: 60, type: "f32", value: barrel.trapezoidDirection },
                { offset: 64, type: "f32", value: barrel.reload },
                { offset: 96, type: "u32", value: ADDON_MAP[barrel.addon] || 0 }
            ];
        }) : [];

        const fields = [ // tankdef fields
            { offset: 4, type: "u32", value: tank.id },
            { offset: 8, type: "u32", value: tank.id },
            { offset: 12, type: "u32", value: tank.id },
            { offset: 16, type: "cstr", value: tank.name.toString() || "" },
            { offset: 28, type: "cstr", value: tank.upgradeMessage.toString() || "" },
            { offset: 40, type: "vector", value: { type: "u32", typeSize: 4, entries: tank.upgrades || [] } },
            { offset: 52, type: "vector", value: { type: "struct", typeSize: 100, entries: barrels } },
            { offset: 64, type: "u32", value: tank.levelRequirement || 0 },
            { offset: 76, type: "u8", value: Number(tank.sides === 4) },
            { offset: 93, type: "u8", value: Number(tank.sides === 16) },
            { offset: 96, type: "u32", value: ADDON_MAP[tank.preAddon] || 0 },
            { offset: 100, type: "u32", value: ADDON_MAP[tank.postAddon] || 0 },
        ];

        $.writeStruct(ptr, fields);
    };

    // TODO Rewrite with new $LinkedList datastructure
    Module.tankDefinitionsTable = new Array(Module.tankDefinitions.length).fill(0); // clear memory
    let lastPtr = MOD_CONFIG.memory.tankDefinitions;
    for(const tank of Module.tankDefinitions) {
        if(!tank) continue;
        const ptr = Module.exports.malloc(244); // length of a tankdef
        Module.HEAPU8.subarray(ptr, ptr + 244).fill(0);
        $(lastPtr).i32 = ptr;
        writeTankDef(ptr, tank);
        Module.tankDefinitionsTable[tank.id] = ptr;
        lastPtr = ptr;
    }

    // Must cover the highest tank id + 1, not the non-null count:
    // leaderboard/death-screen icons look the tank up by id (Decade
    // is 81) and the WASM bounds-checks against this count, so the
    // old non-null count (80, with nulls at 30/37) left ids 80/81
    // out of range and those icons never synced, even though the
    // upgrade menu (direct getTankDefinition) showed them fine.
    // Null slots are now devOnly placeholders server-side, so this
    // equals the server TankCount and the tankId xor stays in sync.
    $(MOD_CONFIG.memory.tankDefinitionsCount).i32 = Module.tankDefinitions.length; // tankId xor based off this
};

// Executes a command callback from a command context
Module.executeCommand = execCtx => {
    const cmd = $(execCtx)[0].cstr;
    const tokens = $(execCtx)[12].vector("cstr", 12);
    
    if(!cmd || !tokens.length) throw `Invalid execution context (ptr: ${execCtx}) received`;
    if(typeof Module.executionCallbackMap[tokens[0]] !== "function") {
        if(!Module.commandDefinitions.find(({ id }) => id === tokens[0])) {
            throw `${Module.executionCallbackMap[tokens]} for command ${cmd} is an invalid callback`;
        }

        if (Game.socket.readyState !== WebSocket.OPEN) return;
        
        return Game.socket.send(new Uint8Array([
            6,
            ...Encoder.encode(tokens[0]), 0,
            tokens.slice(1).length,
            ...tokens.slice(1).flatMap(token => [...Encoder.encode(token), 0])
        ]));
    }

    // [id, ...args], we only need args
    Module.executionCallbackMap[tokens[0]](tokens.slice(1));
};

/*
    Command object: { id, usage, description, callback }
    The execute command function will not check for validity of arguments, you need to do that on your own
*/
Module.loadCommands = (commands = CUSTOM_COMMANDS) => {
    const cmdList = new $LinkedList(MOD_CONFIG.memory.commandList, "struct", 24);
    for(let { id, usage, description, callback, permissionLevel } of commands) {
        if(COMMANDS_LOOKUP[id] || permissionLevel > Module.permissionLevel) continue; // ignore duplicates

        // allocate Command
        const cmdPtr = Module.exports.malloc(40);
        $.writeStruct(cmdPtr, [
            { offset: 0, type: "cstr", value: id },
            { offset: 12, type: "cstr", value: usage || "" },
            { offset: 24, type: "cstr", value: description || "" },
            { offset: 36, type: "u32", value: Module.executeCommandFunctionIndex } // we handle every custom command with the same function
        ]);

        COMMANDS_LOOKUP[id] = cmdPtr;
        if(callback) Module.executionCallbackMap[id] = callback;

        // allocate HashNode
        cmdList.push([
            { offset: 0, type: "u32", value: 0 }, // next node
            { offset: 4, type: "u32", value: 0 }, // hash
            { offset: 8, type: "cstr", value: id }, // command id
            { offset: 20, type: "$", value: cmdPtr } // command def ptr
        ]);
    }
};

const wasmImports = {
    assertFail: (condition, filename, line, func) => Module.abort("Assertion failed: " + Module.UTF8ToString(condition) + ", at: " + [filename ? Module.UTF8ToString(filename) : "unknown filename", line, func ? Module.UTF8ToString(func) : "unknown function"]),
    mapFile: () => -1, // unused
    sysMunmap: (addr, len) => addr === -1 || !len ? -28 : 0, // not really used
    abort: Module.abort,
    asmConstsDII: Module.runASMConst,
    asmConstsIII: Module.runASMConst,
    exitLive: () => Module.exception = "unwind", // unwind stack
    exitForce: () => Module.exit(1), // exit / quit
    getNow: () => performance.now(),
    memCopyBig: (dest, src, num) => { Module.HEAPU8.copyWithin(dest, src, src + num) }, // for large packets
    random: () => Math.random(),
    resizeHeap: () => Module.abort("OOM"), // unable to resize wasm memory
    setMainLoop: Module.setLoop,
    envGet: () => 0, // unused
    envSize: () => 0, // unused
    fdWrite: Module.fdWrite, // used for diep client console
    roundF: d => d >= 0 ? Math.floor(d + 0.5) : Math.ceil(d - 0.5), // no, default Math.round doesn't work :D
    timeString: () => 0, // unused
    wasmMemory: new WebAssembly.Memory(WASM_MEMORY),
    wasmTable: new WebAssembly.Table(WASM_TABLE)
};

Module.todo.push([() => {
    Module.status = "PREPARE";
    // map imports to config
    Module.imports = { a: Object.fromEntries(Object.entries(WASM_IMPORTS).map(([key, name]) => [key, wasmImports[name]])) };
    return [];
}, false]);

Module.todo.push([() => {
    Module.status = "FETCH";
    // fetch necessary info and build
    return [
        (async () => {
            const url = `${CDN}build_${BUILD}.wasm.wasm`;
            let cache;
            try {
                cache = await caches.open("diepcustom-wasm");
                const hit = await cache.match(url);
                if (hit) return await hit.arrayBuffer();
            } catch (error) { console.warn("WASM cache unavailable", error); }

            // A sandboxed frame sends Origin: null instead of the site's origin.
            const buffer = await new Promise((resolve, reject) => {
                const frame = document.createElement("iframe");
                frame.hidden = true;
                frame.setAttribute("sandbox", "allow-scripts");
                const finish = data => {
                    clearTimeout(timer);
                    window.removeEventListener("message", onMessage);
                    frame.remove();
                    if (data instanceof ArrayBuffer) resolve(data);
                    else {
                        alert("Failed to load or verify the WASM build. Check the console for details.");
                        reject(new Error(data?.error || "WASM fetch failed"));
                    }
                };
                const onMessage = event => {
                    if (event.source === frame.contentWindow && event.origin === "null") finish(event.data);
                };
                const timer = setTimeout(() => finish({ error: "WASM fetch timed out" }), 60000);
                window.addEventListener("message", onMessage);
                frame.srcdoc = `<script>
                    fetch(${JSON.stringify(url).replace(/</g, "\\u003c")}, {
                        integrity: ${JSON.stringify(BUILD_INTEGRITY)},
                        credentials: "omit",
                        referrerPolicy: "no-referrer",
                        redirect: "error"
                    }).then(response => {
                        if (!response.ok) throw new Error("WASM HTTP " + response.status);
                        return response.arrayBuffer();
                    }).then(buffer => {
                        parent.postMessage(buffer, "*", [buffer]);
                    }).catch(error => {
                        parent.postMessage({ error: String(error) }, "*");
                    });
                <\/script>`;
                document.body.appendChild(frame);
            });
            try {
                // Store the verified original bytes before Wail modifies them.
                await cache?.put(url, new Response(buffer));
            } catch (error) { console.warn("WASM could not be cached", error); }
            return buffer;
        })(),
        fetch(`${API_BASE}servers`).then(res => res.json()),
        fetch(`${API_BASE}tanks?v=${Date.now()}`, {cache:"no-store"}).then(res => res.json())
    ];
}, true]);

Module.todo.push([(dependency, servers, tanks) => {
    Module.status = "INSTANTIATE";
    Module.servers = servers;
    Module.tankDefinitions = tanks;
    
    const parser = new WailParser(new Uint8Array(dependency));
    
    // original function, we want to modify these
    const originalVectorDone = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.loadVectorDone);
    const originalLoadChangelog = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.loadChangelog);
    const originalLoadGamemodeButtons = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.loadGamemodeButtons);
    const originalLoadTankDefs = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.loadTankDefinitions);
    const originalGetTankDef = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.getTankDefinition);
    const originalFindCommand = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.findCommand);
    const originalDecodeComponentList = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.decodeComponentList);
    const originalCreateEntityAtIndex = parser.getFunctionIndex(MOD_CONFIG.wasmFunctions.createEntityAtIndex);

    // function types
    const types = {
        // void []
        vn: parser.addTypeEntry({
            form: "func",
            params: [],
            returnType: null
        }),
        // void [int]
        vi: parser.addTypeEntry({
            form: "func",
            params: ["i32"],
            returnType: null
        }),
        // int [int]
        ii: parser.addTypeEntry({
            form: "func",
            params: ["i32"],
            returnType: "i32"
        })
    }

    // custom imports
    const imports = {
        loadGamemodeButtons: parser.addImportEntry({
            moduleStr: "mods",
            fieldStr: "loadGamemodeButtons",
            kind: "func",
            type: types.vn 
        }),
        loadChangelog: parser.addImportEntry({
            moduleStr: "mods",
            fieldStr: "loadChangelog",
            kind: "func",
            type: types.vn
        }),
        getTankDefinition: parser.addImportEntry({
            moduleStr: "mods",
            fieldStr: "getTankDefinition",
            kind: "func",
            type: types.ii
        }),
        findCommand: parser.addImportEntry({
            moduleStr: "mods",
            fieldStr: "findCommand",
            kind: "func",
            type: types.ii
        }),
        executeCommand: parser.addImportEntry({
            moduleStr: "mods",
            fieldStr: "executeCommand",
            kind: "func",
            type: types.vi
        })
    };

    Module.imports.mods = {
        loadGamemodeButtons: Module.loadGamemodeButtons,
        loadChangelog: Module.loadChangelog,
        getTankDefinition: Module.getTankDefinition,
        findCommand: Module.getCommand,
        executeCommand: Module.executeCommand
    };

    for(const addonId of Object.keys(CUSTOM_ADDONS)) {
        imports["_addon_" + addonId] = parser.addImportEntry({
            moduleStr: "mods",
            fieldStr: "_addon_" + addonId,
            kind: "func",
            type: types.vi
        });

        parser.addExportEntry(imports["_addon_" + addonId], {
            fieldStr: "_addon_" + addonId,
            kind: "func"
        });

        Module.imports.mods["_addon_" + addonId] = (ptr) => {
            const input = $(ptr);
            if(!ptr || !input.i32) throw "Invalid pointer received on addon callback";
            CUSTOM_ADDONS[addonId](new $Entity(input.i32 !== ptr ? input.$ : input));
        };
    }

    parser.addExportEntry(imports.executeCommand, {
        fieldStr: "executeCommand",
        kind: "func"
    });

    parser.addExportEntry(originalVectorDone, {
        fieldStr: "loadVectorDone",
        kind: "func"
    });
    
    parser.addExportEntry(originalCreateEntityAtIndex, {
        fieldStr: "createEntityAtIndex",
        kind: "func"
    });

    parser.addExportEntry(originalDecodeComponentList, {
        fieldStr: "decodeComponentList",
        kind: "func"
    });

    const findConsecutiveSequenceIndex = (array, sequence) => {
        const indexes = [];
        for(let i = 0; i < array.length - sequence.length + 1; i++) {
            let found = true;
            for(let j = 0; j < sequence.length; j++) {
                if(array[i + j] !== sequence[j]) {
                    found = false;
                    break;
                }
            }
            if(found) {
                indexes.push(i);
            }
        }
        return indexes;
    }
    
    // parses & modifies code function by function
    parser.addCodeElementParser(null, function({ index, bytes }) {
        const ptrPattern = VarUint32ToArray(MOD_CONFIG.memory.netColorTable);
        const geuPattern = [OP_I32_CONST, 19, OP_I32_GE_U];
        const ltuPattern = [OP_I32_CONST, 19, OP_I32_LT_U];
        for(const idx of findConsecutiveSequenceIndex(bytes, ptrPattern)) {
            const arr = Array.from(bytes); // convert to normal array for splicing
            arr.splice(idx, ptrPattern.length, ...VarUint32ToArray(DYNAMIC_TOP_PTR + 4)); // using "empty" space
            bytes = new Uint8Array(arr); // convert back to u8[]
            let check = findConsecutiveSequenceIndex(bytes, geuPattern); // <= kMaxColors
            if(!check.length) {
                check = findConsecutiveSequenceIndex(bytes, ltuPattern); // invert, > kMaxColors
                for(const idx of check) {
                    const arr = Array.from(bytes);
                    arr.splice(idx, ltuPattern.length, OP_I32_CONST, ...VarSint32ToArray(-2), OP_I32_NE); // color code -2 = kMaxColors
                    bytes = new Uint8Array(arr);
                }
            } else {
                for(const idx of check) {
                    const arr = Array.from(bytes);
                    arr.splice(idx, geuPattern.length, OP_I32_CONST, ...VarSint32ToArray(-2), OP_I32_EQ); // color code -2 = kMaxColors
                    bytes = new Uint8Array(arr);
                }
            }
        }
        
        switch(index) {
            // modify load changelog function
            case originalLoadChangelog.i32(): // we only need the part where it checks if the changelog is already loaded to avoid too many import calls
                return new Uint8Array([
                    ...bytes.subarray(0, MOD_CONFIG.wasmFunctionHookOffset.changelog),
                    OP_CALL, ...VarUint32ToArray(imports.loadChangelog.i32()),
                    OP_RETURN,
                    ...bytes.subarray(MOD_CONFIG.wasmFunctionHookOffset.changelog)
                ]);
            // modify load gamemode buttons function
            case originalLoadGamemodeButtons.i32(): // we only need the part where it checks if the buttons are already loaded to avoid too many import calls
                return new Uint8Array([
                    ...bytes.subarray(0, MOD_CONFIG.wasmFunctionHookOffset.gamemodeButtons),
                    OP_CALL, ...VarUint32ToArray(imports.loadGamemodeButtons.i32()),
                    OP_RETURN,
                    ...bytes.subarray(MOD_CONFIG.wasmFunctionHookOffset.gamemodeButtons)
                ]);
            // overwrite get tankdef function
            case originalGetTankDef.i32(): // we modify this to call a js function which then returns the tank def ptr from a table
                return new Uint8Array([
                    OP_GET_LOCAL, 0,
                    OP_CALL, ...VarUint32ToArray(imports.getTankDefinition.i32()),
                    OP_RETURN,
                    OP_END
                ]);
            // overwrite find command function
            case originalFindCommand.i32():
                return new Uint8Array([
                    OP_GET_LOCAL, 0,
                    OP_CALL, ...VarUint32ToArray(imports.findCommand.i32()),
                    OP_RETURN,
                    OP_END
                ]);
            // delete tankdefs loading function
            case originalLoadTankDefs.i32(): // we dont want this to run anymore because it will call the original tank wrapper function
                return new Uint8Array([
                    OP_END
                ]);
            // no interesting index
            default:
                return bytes;
        }
    });

    // parse modded wasm
    parser.parse();
    // instantiate
    return [new Promise(resolve => WebAssembly.instantiate(parser.write(), Module.imports).then(res => resolve(res.instance), reason => Module.abort(reason)))];
}, true]);

Module.todo.push([instance => {
    Module.status = "INITIALIZE";
    // Exports
    Module.exports = Object.fromEntries(Object.entries(instance.exports).map(([key, func]) => [WASM_EXPORTS[key], func]));    
    Module.rawExports = instance.exports;
    // Memory
    Module.memBuf = wasmImports.wasmMemory.buffer,
    Module.HEAPU8 = new Uint8Array(Module.memBuf);
    Module.HEAP8 = new Int8Array(Module.memBuf);
    Module.HEAPU16 = new Uint16Array(Module.memBuf);
    Module.HEAP16 = new Int16Array(Module.memBuf);
    Module.HEAPU32 = new Uint32Array(Module.memBuf);
    Module.HEAP32 = new Int32Array(Module.memBuf);
    Module.HEAPF32 = new Float32Array(Module.memBuf);
    Module.HEAPF64 = new Float64Array(Module.memBuf);
    Module.HEAPU64 = new BigUint64Array(Module.memBuf);
    Module.HEAP64 = new BigInt64Array(Module.memBuf);
    // Cp5 Contexts
    Module.cp5 = {
        contexts: [],
        images: [],
        sockets: [],
        patterns: []
    };
    // window.input & misc, see input.js
    window.setupInput();
    return [];
}, false]);

Module.todo.push([() => {
    window.Game = {
        reloadColors: async () => {
            Module.colors = await fetch(`${API_BASE}colors`).then(res => res.json());
            Module.loadColors();
        },
        // refetches servers & resets gamemode buttons
        reloadServers: async () => {
            Module.servers = await fetch(`${API_BASE}servers`).then(res => res.json());
            Module.loadGamemodeButtons();
        },
        // refetches tankdefs & resets them
        reloadTanks: async () => {
            Module.tankDefinitions = await fetch(`${API_BASE}tanks?v=${Date.now()}`, {cache:"no-store"}).then(res => res.json());
            if(Module.tankDefinitionsTable) {
                for(const tankDef of Module.tankDefinitionsTable) {
                    if(tankDef) Module.exports.free(tankDef);
                }
            }
            Module.loadTankDefinitions();
        },
        reloadCommands: async () => {
            Module.commandDefinitions = await fetch(`${API_BASE}commands`).then(res => res.json());
            Module.loadCommands(Module.commandDefinitions); // remote
            Module.loadCommands(); // local
        },
        // sets changelog (input: [...""])
        changeChangelog: (lines) => Module.loadChangelog(lines),
        // main socket, see also Module.cp5.sockets[0]
        get socket() {
            return Module.cp5.sockets[0];
        },
        // executes spawn command
        spawn: name => window.input.execute(`game_spawn ${name}`),
        // executes reconnect command
        reconnect: () => window.input.execute(`lb_reconnect`)
    };

    // custom commands
    Module.executeCommandFunctionIndex = Module.imports.a.table.grow(1);
    Module.imports.a.table.set(Module.executeCommandFunctionIndex, Module.rawExports.executeCommand);

    // custom addons
    for(const addonId of Object.keys(CUSTOM_ADDONS)) {
        ADDON_MAP[addonId] = Module.imports.a.table.grow(1);
        Module.imports.a.table.set(ADDON_MAP[addonId],  Module.rawExports["_addon_" + addonId]);
    }

    Module.status = "START";
    // emscripten requirements
    Module.HEAP32[DYNAMIC_TOP_PTR >> 2] = DYNAMIC_BASE;
    Module.isRunning = true;
    Module.exports.wasmCallCtors();
    Module.exports.main();


    const reloadServersInterval = () => setTimeout(() => {
        reloadServersInterval();
        if(Module.reloadServersInterval < 0) return;
        Game.reloadServers(); 
    }, Module.reloadServersInterval);
    reloadServersInterval();

    const reloadTanksInterval = () => setTimeout(() => {
        reloadTanksInterval();
        if(Module.reloadTanksInterval < 0) return;
        Game.reloadTanks();
    }, Module.reloadTanksInterval);
    reloadTanksInterval();

    const reloadCommandsInterval = () => setTimeout(() => {
        reloadCommandsInterval();
        if(Module.reloadCommandsInterval < 0) return;
        Game.reloadCommands();
    }, Module.reloadCommandsInterval);
    reloadCommandsInterval();
    
    const reloadColorsInterval = () => setTimeout(() => {
        reloadColorsInterval();
        if(Module.reloadColorsInterval < 0) return;
        Game.reloadColors();
    }, Module.reloadColorsInterval);
    reloadColorsInterval();
}, false]);


const PING_PACKET = new Uint8Array([5]);
function sendThrottledPing(socket) {
    const now = performance.now();
    const socketPtr = Module.HEAPU32[SOCKET_PTR >> 2];
    const lastPingTimePtr = socketPtr + LAST_PING_TIME_OFFSET;

    const timeSinceLastPing = now - Module.HEAPF64[lastPingTimePtr >> 3];
    if (timeSinceLastPing >= PING_THROTTLE_MS) {
        return socket.send(PING_PACKET);
    }

    // This is okay as this function won't be called again until
    // after the pong is received from the server.
    setTimeout(() => requestAnimationFrame(() => {
        if (socket.readyState !== WebSocket.OPEN) return;
        Module.HEAPF64[lastPingTimePtr >> 3] = Module.HEAPF64[TIME_NOW_PTR >> 3];
        socket.send(PING_PACKET);
    }), PING_THROTTLE_MS - timeSinceLastPing);
}

// Part of the original emscripten bootstrap
class ASMConsts {
    static createCanvasCtxWithAlpha(canvasId, alpha) {
        const canvas = document.getElementById(Module.UTF8ToString(canvasId));
        if(!canvas) return -1;
        const ctx = canvas.getContext("2d", {
            alpha: Boolean(alpha)
        });
        for (let i = 0; i < Module.cp5.contexts.length; ++i) {
            if (Module.cp5.contexts[i] !== null) continue;
            Module.cp5.contexts[i] = ctx;
            return i;
        }
        Module.cp5.contexts.push(ctx);
        return Module.cp5.contexts.length - 1;
    }

    static createImage(src) {
        const img = new Image;
        img.isLoaded = false;
        img.onload = () => img.isLoaded = true;
        img.src = `${CDN}${Module.UTF8ToString(src)}`;
        for (let i = 0; i < Module.cp5.images.length; ++i) {
            if (Module.cp5.images[i] !== null) continue;
            Module.cp5.images[i] = img;
            return i;
        }
        Module.cp5.images.push(img);
        return Module.cp5.images.length - 1;
    }

    static websocketSend(socketId, packetStart, packetLength) {
        const socket = Module.cp5.sockets[socketId];
        if(!socket || socket.readyState !== 1) return 0;
        const packetId = Module.HEAPU8[packetStart];
        if (packetId === 5) {
            sendThrottledPing(socket);
            return 1;
        }
        try {
            socket.send(Module.HEAP8.subarray(packetStart, packetStart + packetLength));
        } catch(e) {}
        return 1;
    }

    static wipeContext(index) {
        Module.cp5.contexts[index] = null;
    }

    static modulo(a, b) {
        return a % b;
    }

    static wipeSocket(index) {
        const socket = Module.cp5.sockets[index];
        socket.onopen = socket.onclose = socket.onmessage = socket.onerror = function() {};
        for(let i = 0; i < socket.events.length; ++i) Module.exports.free(socket.events[i][1]);
        socket.events = null;
        try {
            socket.close();
        } catch(e) {}
        Module.cp5.sockets[index] = null;
    }

    static setTextInput(value) {
        Module.textInput.value = Module.UTF8ToString(value);
    }

    static wipeImage(index) {
        Module.cp5.images[index] = null;
    }

    static reloadWindowTimeout() {
        //setTimeout(() => window.location.reload(), 100);
    }

    static existsInWindowObject(key) {
        return Boolean(window[Module.UTF8ToString(key)]);
    }

    // 6 (ads)

    static getQueries() {
        const queryString = window.location.href.split("?")[0];
        return Module.allocateUTF8(queryString.slice(0, queryString.lastIndexOf("/")));
    }

    // 2 (ads)

    static getLocalStorage(key, length) {
        const keyStr = Module.UTF8ToString(key);
        let str = window.localStorage[keyStr] || "";
        if(
            keyStr === "gamemode"
            && Module.servers
            && Module.servers.length
            && !Module.servers.find(({ gamemode }) => window.localStorage[keyStr] === gamemode)
        ) str = Module.servers[0].gamemode;
        Module.HEAPU32[length >> 2] = str.length;
        return Module.allocateUTF8(str);
    }

    static deleteLocalStorage(key) {
        delete window.localStorage[Module.UTF8ToString(key)];
    }

    static removeChildNode(nodeId) {
        const node = document.getElementById(Module.UTF8ToString(nodeId));
        if(node && node.parentNode) node.parentNode.removeChild(node);
    }

    static checkElementProperty(elementId, propertyKey, propertyIndex, value) {
        const element = document.getElementById(Module.UTF8ToString(elementId));
        const key = Module.UTF8ToString(propertyKey);
        if(!element || !element[key]) return true;
        return element[key][Module.UTF8ToString(propertyIndex)] === Module.UTF8ToString(value);
    }

    static existsQueryOrIsBlank(query) {
        const elements = document.querySelectorAll(Module.UTF8ToString(query));
        for(let i = 0; i < elements.length; ++i)
            if(elements[i].src === "about:blank") return true;
        return elements.length === 0;
    }

    // 1 (ads)

    static setLocalStorage(key, valueStart, valueLength) {
        window.localStorage[Module.UTF8ToString(key)] = Decoder.decode(Module.HEAPU8.subarray(valueStart, valueStart + valueLength));
    }

    // 3 (ads)

    static getGamepad() {
        return window.navigator.getGamepads && window.navigator.getGamepads()[0]?.mapping === "standard";
    }

    static toggleFullscreen() {
        const requestMethod = document.body.requestFullScreen || document.body.webkitRequestFullScreen || document.body.mozRequestFullScreen || document.body.msRequestFullScreen;
        const cancelMethod = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
        if(!requestMethod && !cancelMethod) return;
        requestMethod ? requestMethod.call(document.body) : cancelMethod.call(document);
    }

    static getCanvasSize(ctxId, width, height) {
        const canvas = Module.cp5.contexts[ctxId].canvas;
        Module.HEAP32[width >> 2] = canvas.width;
        Module.HEAP32[height >> 2] = canvas.height;
    }

    static setCursorDefault() {
        document.getElementById("canvas").style.cursor = "default";
    }

    static setCursorPointer() {
        document.getElementById("canvas").style.cursor = "pointer";
    }

    static setCursorText() {
        document.getElementById("canvas").style.cursor = "text";
    }

    static getTextInput() {
        return Module.allocateUTF8(Module.textInput.value);
    }

    static enableTyping(left, top, width, height, enabled) {
        window.setTyping(true);
        Module.textInputContainer.style.display = "block";
        Module.textInputContainer.style.position = "absolute";
        Module.textInputContainer.style.left = window.unscale(left) + "px";
        Module.textInputContainer.style.top = window.unscale(top) + "px";
        Module.textInput.style.width = window.unscale(width * 0.96) + "px";
        Module.textInput.style.height = window.unscale(height) + "px";
        Module.textInput.style.lineHeight = window.unscale(height * 0.9) + "px";
        Module.textInput.style.fontSize = window.unscale(height * 0.9) + "px";
        Module.textInput.style.paddingLeft = "5px";
        Module.textInput.style.paddingRight = "5px";
        Module.textInput.disabled = !enabled;
        Module.textInput.focus();
    }

    static disableTyping() {
        window.setTyping(false);
        Module.textInput.blur();
        Module.textInput.value = "";
        Module.textInputContainer.style.display = "none";
    }

    static focusCanvas() {
        const canvas = document.getElementById("canvas");
        if(document.activeElement && document.activeElement !== canvas) document.activeElement.blur()
        canvas.focus();
    }

    static setCanvasSize(ctxId, width, height) {
        const canvas = Module.cp5.contexts[ctxId].canvas;
        canvas.width = width;
        canvas.height = height;
    }

    // 1 (ads)

    static copyUTF8(original) {
        return Module.allocateUTF8(Module.UTF8ToString(original));
    }

    static alert(text) {
        window.alert(Module.UTF8ToString(text));
    }

    static saveContext(ctxId) {
        Module.cp5.contexts[ctxId].save();
    }

    static restoreContext(ctxId) {
        Module.cp5.contexts[ctxId].restore();
    }

    static scaleContextAlpha(ctxId, alpha) {
        Module.cp5.contexts[ctxId].globalAlpha *= alpha;
    }

    // 5 (ads)

    static setContextFillStyle(ctxId, r, g, b) {
        Module.cp5.contexts[ctxId].fillStyle = "rgb(" + r + "," + g + "," + b + ")";
    }

    static setContextTransform(ctxId, a, b, c, d, e, f) {
        Module.cp5.contexts[ctxId].setTransform(a, b, c, d, e, f);
    }

    static contextFillRect(ctxId) {
        Module.cp5.contexts[ctxId].fillRect(0, 0, 1, 1);
    }

    static contextBeginPath(ctxId) {
        Module.cp5.contexts[ctxId].beginPath();
    }

    static contextClip(ctxId) {
        Module.cp5.contexts[ctxId].clip();
    }

    static contextFill(ctxId) {
        Module.cp5.contexts[ctxId].fill();
    }

    static setContextLineJoinRound(ctxId) {
        Module.cp5.contexts[ctxId].lineJoin = "round";
    }

    static setContextLineJoinBevel(ctxId) {
        Module.cp5.contexts[ctxId].lineJoin = "bevel";
    }

    static setContextLineJoinMiter(ctxId) {
        Module.cp5.contexts[ctxId].lineJoin = "miter";
    }

    static setContextLineWidth(ctxId, width) {
        Module.cp5.contexts[ctxId].lineWidth = width;
    }

    static setContextStrokeStyle(ctxId, r, g, b) {
        Module.cp5.contexts[ctxId].strokeStyle = "rgb(" + r + "," + g + "," + b + ")";
    }

    static setContextTransformBounds(ctxId, a, b, c, d) {
        Module.cp5.contexts[ctxId].setTransform(a, b, c, d, 0, 0);
    }

    static contextStroke(ctxId) {
        Module.cp5.contexts[ctxId].stroke();
    }

    // draws one pixel
    static contextRect(ctxId) {
        Module.cp5.contexts[ctxId].rect(0, 0, 1, 1);
    }

    static getFontsLoaded() {
        return document.fonts.check("1px Ubuntu");
    }

    static setContextFont(ctxId, fontSize) {
        Module.cp5.contexts[ctxId].font = fontSize + "px Ubuntu";
    }

    static measureContextTextWidth(ctxId, text) {
        return Module.cp5.contexts[ctxId].measureText(Module.UTF8ToString(text)).width;
    }

    static setContextAlpha(ctxId, alpha) {
        Module.cp5.contexts[ctxId].globalAlpha = alpha;
    }

    static contextFillText(ctxId, text) {
        Module.cp5.contexts[ctxId].fillText(Module.UTF8ToString(text), 0, 0);
    }

    static contextStrokeText(ctxId, text) {
        Module.cp5.contexts[ctxId].strokeText(Module.UTF8ToString(text), 0, 0);
    }

    static setContextTextBaselineTop(ctxId) {
        Module.cp5.contexts[ctxId].textBaseline = "top";
    }

    static setContextTextBaselineHanging(ctxId) {
        Module.cp5.contexts[ctxId].textBaseline = "hanging";
    }

    static setContextTextBaselineMiddle(ctxId) {
        Module.cp5.contexts[ctxId].textBaseline = "middle";
    }

    static setContextTextBaselineAlphabetic(ctxId) {
        Module.cp5.contexts[ctxId].textBaseline = "alphabetic";
    }

    static setContextTextBaselineIdeographic(ctxId) {
        Module.cp5.contexts[ctxId].textBaseline = "ideographic";
    }

    static setContextTextBaselineBottom(ctxId) {
        Module.cp5.contexts[ctxId].textBaseline = "bottom";
    }

    static setContextTransformNormalize(ctxId) {
        Module.cp5.contexts[ctxId].setTransform(1, 0, 0, 1, 0, 0);
    }

    static contextMoveTo(ctxId, x, y) {
        Module.cp5.contexts[ctxId].moveTo(x, y);
    }

    static contextLineTo(ctxId, x, y) {
        Module.cp5.contexts[ctxId].lineTo(x, y);
    }

    static contextClosePath(ctxId) {
        Module.cp5.contexts[ctxId].closePath();
    }

    static contextArc(ctxId, startAngle, endAngle, counterclockwise) {
        Module.cp5.contexts[ctxId].arc(0, 0, 1, startAngle, endAngle, counterclockwise)
    } 

    static copyToKeyboard(text) {
        window?.navigator?.clipboard?.writeText(Module.UTF8ToString(text));
    }

    static setLocation(newLocation) {
        // open in new tab instead
        window.open(Module.UTF8ToString(newLocation));
    }

    static contextDrawImage(ctxId, imgId) {
        const img = Module.cp5.images[imgId];
        if(!img.isLoaded || img.width === 0 || img.height === 0) return;
        Module.cp5.contexts[ctxId].drawImage(img, 0, 0, img.width, img.height, 0, 0, 1, 1);
    }

    static getImage(imgId, isLoaded, width, height) {
        const img = Module.cp5.images[imgId];
        Module.HEAPU8[isLoaded >> 0] = img.isLoaded;
        Module.HEAP32[width >> 2] = img.width;
        Module.HEAP32[height >> 2] = img.height;
    }

    static contextDrawCanvas(ctxId, targetCtxId) {
        Module.cp5.contexts[ctxId].drawImage(Module.cp5.contexts[targetCtxId].canvas, 0, 0);
    }

    static setContextLineCapButt(ctxId) {
        Module.cp5.contexts[ctxId].lineCap = "butt";
    }

    static setContextLineCapRound(ctxId) {
        Module.cp5.contexts[ctxId].lineCap = "round";
    }

    static setContextLineCapSquare(ctxId) {
        Module.cp5.contexts[ctxId].lineCap = "square";
    }

    static contextStrokeRect(ctxId) {
        Module.cp5.contexts[ctxId].strokeRect(0, 0, 1, 1);
    }

    static contextDrawFullCanvas(ctxId, targetCtxId) {
        const canvas = Module.cp5.contexts[targetCtxId].canvas;
        Module.cp5.contexts[ctxId].drawImage(canvas, 0, 0, canvas.width, canvas.height, 0, 0, 1, 1);
    }
    
    static isContextPatternAvailable() {
        return Boolean(CanvasRenderingContext2D.prototype.createPattern);
    }

    static createContextPattern(ctxId, targetCtxId) {
        const pattern = Module.cp5.contexts[ctxId].createPattern(Module.cp5.contexts[targetCtxId].canvas, null);
        for (let i = 0; i < Module.cp5.patterns.length; ++i) {
            if (Module.cp5.patterns[i] !== null) continue;
            Module.cp5.patterns[i] = pattern;
            return i;
        }
        Module.cp5.patterns.push(pattern);
        return Module.cp5.patterns.length - 1;
    }

    static contextGetPixelColor(ctxId, x, y) {
        const data = Module.cp5.contexts[ctxId].getImageData(x, y, 1, 1);
        return data.data[0] << 16 | data.data[1] << 8 | data.data[2];
    }

    static contextDrawCanvasSourceToPixel(ctxId, targetCtxId, x, y, w, h) {
        Module.cp5.contexts[ctxId].drawImage(Module.cp5.contexts[targetCtxId].canvas, x, y, w, h, 0, 0, 1, 1);
    }

    static contextFillRectWithPattern(ctxId, patternId, width, height) {
        Module.cp5.contexts[ctxId].fillStyle = Module.cp5.patterns[patternId];
        Module.cp5.contexts[ctxId].fillRect(0, 0, width, height);
    }

    static wipePattern(patternId) {
        Module.cp5.patterns[patternId] = null;
    }

    // 2 (verifying bootstrap integrity ?)

    static existsQuery(query) {
        return document.querySelector(Module.UTF8ToString(query)) !== null;
    }

    // 1 (anticheat)

    // used for shadow root
    static canvasHasSamePropertyAsDocumentBody(property) {
        const propertyKey = Module.UTF8ToString(property);
        return document.getElementById("canvas")[propertyKey] !== document.body[propertyKey];
    }

    // used for shadow root
    static existsDocumentBodyProperty(property) {
        return document.body[Module.UTF8ToString(property)] !== undefined;
    }

    // used for shadow root
    static existsDocumentBodyProperty2(property) {
        return Boolean(document.body[Module.UTF8ToString(property)]);
    }

    // used for shadow root
    static existsDivPropertyAndEqualsPropertyOnDocumentBody(propertyDiv, propertyBody) {
        const propertyDivKey = Module.UTF8ToString(propertyDiv);
        const div = document.createElement("div");
        if(!div[propertyDivKey]) return;
        return div[propertyDivKey]() === document.body[Module.UTF8ToString(propertyBody)];
    }

    // 3 (anticheat)

    // anticheat but need to be kept
    static acCheckWindow(property) {
        if(Module.UTF8ToString(property) === "navigator") return true;
    }

    static getDocumentBody() {
        return Module.allocateUTF8(document.body.innerHTML);
    }

    // 2 (anticheat)

    static getUserAgent() {
        return Module.allocateUTF8(window.navigator.userAgent);
    }

    // 1 (anticheat)

    static getQuerySelectorToString() {
        return Module.allocateUTF8("function querySelector() { [native code] }");
    }
    
    static getFillTextToString() {
        return Module.allocateUTF8("function fillText() { [native code] }");
    }

    static getStrokeRectToString() {
        return Module.allocateUTF8("function strokeRect() { [native code] }");
    }

    static getStrokeTextToString() {
        return Module.allocateUTF8("function strokeText() { [native code] }");
    }

    static getScaleToString() {
        return Module.allocateUTF8("function scale() { [native code] }");
    }

    static getTranslateToString() {
        return Module.allocateUTF8("function translate() { [native code] }");
    }

    static getFillRectToString() {
        return Module.allocateUTF8("function fillRect() { [native code] }");
    }

    static getRotateToString() {
        return Module.allocateUTF8("function rotate() { [native code] }");
    }

    static getGetImageDataToString() {
        return Module.allocateUTF8("function getImageData() { [native code] }");
    }

    // 1 (ads)

    static contextClearRect(ctxId) {
        const ctx = Module.cp5.contexts[ctxId];
        const canvas = ctx.canvas;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    static createCanvasCtx() {
        const ctx = document.createElement("canvas").getContext("2d");
        for(let i = 0; i < Module.cp5.contexts.length; ++i) {
            if(Module.cp5.contexts[i]) continue;
            Module.cp5.contexts[i] = ctx;
            return i; 
        }
        Module.cp5.contexts.push(ctx);
        return Module.cp5.contexts.length - 1;
    }

    static setContextMiterLimit(ctxId, miterLimit) {
        Module.cp5.contexts[ctxId].miterLimit = miterLimit;
    }

    static getWindowLocation() {
        return Module.allocateUTF8(window.location.hash);
    }

    static setLoadingStatus(status) {
        if(window.setLoadingStatus) window.setLoadingStatus(Module.UTF8ToString(status));
    }

    static m28nReply(requestId, endpoint) {
        if(!Module.servers || !Module.servers.length) return console.warn("No Servers Found");
        const server = Module.servers.find(({ gamemode }) => gamemode === Module.UTF8ToString(endpoint).slice(7)) || Module.servers[0];
        const id = Module.allocateUTF8(server.gamemode);
        const ipv4 = Module.allocateUTF8(server.gamemode);
        const ipv6 = Module.allocateUTF8(server.gamemode);
        Module.exports.restReply(requestId, id, ipv4, ipv6);
        Module.exports.free(id);
        Module.exports.free(ipv4);
        Module.exports.free(ipv6);
    }

    static isSSL() {
        return false;
    }

    static createWebSocket(urlPtr) {
        const url = Module.UTF8ToString(urlPtr);
        const renderToken = window.__renderToken || "";
        window.__renderToken = null;
        window.__fetchRenderToken(); // fresh token for the next connection
        // Gamemode for the /api/scores poll (exact scores without
        // render-state pairing; see pollScores near the top).
        window.__scoreMode = url.slice(5, url.length - 4);
        // New server Client defaults seasonalChristmas=false; force
        // the HTTP poll to re-apply and re-ack for this connection.
        window.__seasonalServerAck = null;
        window.__seasonalAckMatched = 0;
        window.__pollSeasonalEffect?.();
        const ws = new WebSocket(`ws${location.protocol.slice(4)}//${location.host}/${url.slice(5, url.length - 4)}${renderToken ? `?renderToken=${encodeURIComponent(renderToken)}` : ""}`);
        // Render-state socket with auto-reconnect: if it drops (or the
        // token was not ready when the game socket opened), exact raw
        // scores stop arriving and >=1m text fell back to padding the
        // WASM 0.1m value ("1.3m" -> "1.30m" for a real 1.28m, only
        // updating every 100k instead of every 5001 = 0.01m). Fetch a
        // fresh one-time token and re-pair; the server binds it to the
        // sole unpaired client from this IP. Last-known scores are
        // kept across reconnects (never cleared) so formatting keeps
        // using exact values meanwhile.
        // Generation guard: a new game socket (mode switch/respawn)
        // supersedes any previous render stream. Without this, two
        // streams could both stay open and alternately overwrite
        // __playerScores -- the older arena's frozen score then won
        // sometimes, so crossing x.x5001 did not add 0.01m on the
        // head/leaderboard text until the newer stream happened to
        // write last.
        const renderGen = (window.__renderGen = (window.__renderGen || 0) + 1);
        if (window.__renderStateSocket) {
            try { window.__renderStateSocket.close(); } catch { /* already closing */ }
            window.__renderStateSocket = null;
        }
        let reconnectTimer = null;
        const scheduleReconnect = () => {
            if (reconnectTimer || renderGen !== window.__renderGen) return;
            // Retry until paired or the game socket dies: the old
            // one-shot fetch gave up silently on any failure, leaving
            // formatting on last-known (frozen) exact scores forever.
            reconnectTimer = setTimeout(() => {
                reconnectTimer = null;
                if (renderGen !== window.__renderGen) return;
                if (ws.readyState !== WebSocket.OPEN) {
                    if (ws.readyState === WebSocket.CONNECTING) scheduleReconnect();
                    return;
                }
                fetch("/render-token", { cache: "no-store" })
                    .then(r => r.ok ? r.json() : null)
                    .then(data => {
                        if (renderGen !== window.__renderGen) return;
                        if (data?.token) openRenderState(data.token);
                        else scheduleReconnect();
                    })
                    .catch(() => scheduleReconnect());
            }, 1000);
        };
        const openRenderState = token => {
            const rs = new WebSocket(`ws${location.protocol.slice(4)}//${location.host}/render-state?token=${encodeURIComponent(token)}`);
            window.__renderStateSocket = rs;
            // Watchdog: the server heartbeats every 40ms, so >2s of
            // silence means a half-open socket (proxy/network drop
            // with no close event). Without this, no reconnect ever
            // fired and the stale-score fallback froze the display
            // at the pre-boundary value (last four digits past 5001
            // but no +0.01m). Closing triggers the reconnect below.
            window.__renderStateAt = performance.now();
            rs.onopen = () => {
                try { rs.send(JSON.stringify({ type: "setSeasonalEffect",
                    christmas: window.__seasonalEffect === "christmas" })); } catch { /* ignore */ }
            };
            const watchdog = setInterval(() => {
                if (renderGen !== window.__renderGen
                    || window.__renderStateSocket !== rs) {
                    clearInterval(watchdog);
                    return;
                }
                if (ws.readyState === WebSocket.OPEN
                    && performance.now() - (window.__renderStateAt || 0) > 2000) {
                    console.log('[RenderState] stale stream; forcing reconnect');
                    try { rs.close(); } catch { /* onclose reconnects */ }
                }
            }, 500);
            rs.onmessage = e => {
                if (renderGen !== window.__renderGen
                    || window.__renderStateSocket !== rs) return;
                try {
                    const data = JSON.parse(e.data);
                    window.__arenaCloserForm = !!data.arenaCloser;
                    if (typeof data.seasonalChristmas === "boolean") {
                        window.__seasonalServerAck = data.seasonalChristmas;
                        window.__seasonalAckSource = "render";
                        window.__seasonalAckMatched = Math.max(1, window.__seasonalAckMatched || 0);
                    }
                    if (typeof data.botCount === "number") window.__botCount = data.botCount;
                    if (typeof data.practiceMode === "string") window.__practiceMode = data.practiceMode;
                    if (typeof data.angle === "number") window.__arenaCloserAngle = data.angle;
                    if (typeof data.score === "number") window.__ownScore = data.score;
                    if (typeof data.name === "string") window.__ownName = data.name;
                    if (Array.isArray(data.scoreboard)) window.__scoreboardScores = data.scoreboard;
                    if (Array.isArray(data.players)) window.__playerScores = data.players;
                    window.__renderStateAt = performance.now();
                } catch { /* ignore malformed render-state */ }
            };
            rs.onclose = () => {
                clearInterval(watchdog);
                if (renderGen !== window.__renderGen) return;
                if (window.__renderStateSocket === rs) window.__renderStateSocket = null;
                window.__arenaCloserForm = false;
                console.log('[RenderState] closed; reconnecting');
                if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)
                    scheduleReconnect();
            };
        };
        if (renderToken) {
            openRenderState(renderToken);
        } else {
            console.log('[RenderState] no token yet; will pair after game socket opens');
            ws.addEventListener("open", () => scheduleReconnect(), { once: true });
        }
        ws.binaryType = "arraybuffer";
        ws.events = [];
        ws.onopen = function() {
            ws.events.push([2, 0, 0]);
            Module.exports.checkWS();
        };
        ws.onerror = function() {
            ws.events.push([3, 0, 0]);
            Module.exports.checkWS();
        };
        ws.onclose = function({ reason }) {
            ws.events.push([4, 0, 0]);
            Module.exports.checkWS();
            if(reason) console.log("WebSocket closed due to:", reason);
        };
        ws.onmessage = function(e) {
            const view = new Uint8Array(e.data);
            if(view[0] === 7) {
                let out = 0, i = 0, at = 1;
                while(view[at] & 0x80) {
                    out |= (view[at++] & 0x7f) << i;
                    i += 7;
                }
                out |= (view[at++] & 0x7f) << i;
                Module.permissionLevel = (0 - (out & 1)) ^ (out >>> 1);
                window.Game.reloadCommands();
            }
            const ptr = Module.exports.malloc(view.length);
            Module.HEAP8.set(view, ptr);
            ws.events.push([1, ptr, view.length]);
            Module.exports.checkWS();
        };
        for (let i = 0; i < Module.cp5.sockets.length; ++i) {
            if (Module.cp5.sockets[i] != null)
                continue;
            Module.cp5.sockets[i] = ws;
            return i;
        }

        if(Module.reloadServersInterval === -2) Game.reloadServers();
        if(Module.reloadTanksInterval === -2) Game.reloadTanks(); 
        if(Module.reloadCommandsInterval === -2) Game.reloadCommands();
        if(Module.reloadColorsInterval === -2) Game.reloadColors();

        Module.cp5.sockets.push(ws);
        return Module.cp5.sockets.length - 1;
    }

    static findServerById(requestId, endpoint) {
        Module.exports.restReply(requestId, 0, 0, 0);
    }

    static invalidPartyId() {
        alert("Invalid party ID");
    }

    static wipeLocation() {
        window.location.hash = "";
    }

    static getGamepadAxe(axeId) {
        const axes = window.navigator.getGamepads()[0].axes;
        if(axeId >= axes.length) return;
        return axes[axeId];
    }

    static getGamepadButtonPressed(buttonId) {
        const buttons = window.navigator.getGamepads()[0].buttons;
        if(buttonId >= buttons.length) return;
        return buttons[buttonId].pressed;
    }

    static pollWebSocketEvent(socketId, msg, length) {
        const ws = Module.cp5.sockets[socketId];
        if(ws.events.length === 0) return null;
        const event = ws.events.shift();
        Module.HEAPU32[msg >> 2] = event[1]; // packet ptr
        Module.HEAP32[length >> 2] = event[2]; // packet length
        return event[0]; // type
    }

    static updateToNewVersion(version) {
        console.log(Module.UTF8ToString(version));
        setTimeout(() => window.location.reload());
    }

    // 1 (pow)

    static reloadWindow() {
        setTimeout(() => window.location.reload());
    }

    static getWindowLocationSearch() {
        return Module.allocateUTF8(window.location.search);
    }

    static getWindowReferrer() {
        return Module.allocateUTF8(window.document.referrer);
    }

    // 7 (fingerprinting)

    static empty() {}
}

Module.run();
