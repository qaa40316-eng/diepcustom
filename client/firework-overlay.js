/*
    Firework exact-appearance overlay.

    The WASM client cannot express the official Firework barrel geometry
    (pack distance / startDistance / muzzleScale have no WASM fields), so
    for the player's own Firework the server hides the WASM barrels for
    this viewer only (see UpcreateCompiler.viewerOpacity) and this overlay
    draws the official Firework.svg polygons instead, following the own
    tank's position/angle streamed over the Render State Bridge.

    SVG geometry (body radius 50), drawn in order, body on top:
      polygon 1: (15,21.1) (95,28.2) (95,-28.2) (15,-21.1)
      polygon 2: (0,26.8)  (80,35.7) (80,-35.7) (0,-26.8)
      polygon 3: (15,45)   (60,33.7) (60,-33.7) (15,-45)
      fill #999999, stroke rgb(110,110,110), stroke-width 7.5, round joins
    The body itself stays the WASM-drawn circle: after drawing the
    polygons we erase the body disc from the overlay (destination-out),
    which puts the polygons visually underneath the body exactly like
    the SVG layer order.
*/
(function () {
    const FIREWORK_TANK_ID = 60;
    const POLYGONS = [
        [[15, 21.1], [95, 28.2], [95, -28.2], [15, -21.1]],
        [[0, 26.8], [80, 35.7], [80, -35.7], [0, -26.8]],
        [[15, 45], [60, 33.7], [60, -33.7], [15, -45]]
    ];

    const gameCanvas = document.getElementById("canvas");
    const canvas = document.createElement("canvas");
    canvas.id = "firework-overlay";
    canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1;";
    document.body.appendChild(canvas);
    const ctx = canvas.getContext("2d");

    let state = null;       // latest render-state message
    let receivedAt = 0;     // performance.now() when it arrived
    let angularVel = 0;     // rad/ms, from the last two states

    window.__fireworkOverlay = {
        setState(data) {
            const now = performance.now();
            if (state && data && data.tankId === FIREWORK_TANK_ID && state.tankId === FIREWORK_TANK_ID) {
                const dt = now - receivedAt;
                if (dt > 0 && dt < 250) {
                    let dAngle = data.angle - state.angle;
                    while (dAngle > Math.PI) dAngle -= Math.PI * 2;
                    while (dAngle < -Math.PI) dAngle += Math.PI * 2;
                    // Clamp wild flicks; extrapolation is capped below anyway.
                    angularVel = Math.max(-0.02, Math.min(0.02, dAngle / dt));
                }
            } else {
                angularVel = 0;
            }
            state = data;
            receivedAt = now;
        },
        clear() {
            state = null;
            angularVel = 0;
        }
    };

    function draw() {
        requestAnimationFrame(draw);
        // Match the game canvas backing store (device pixels) exactly.
        if (canvas.width !== gameCanvas.width || canvas.height !== gameCanvas.height) {
            canvas.width = gameCanvas.width;
            canvas.height = gameCanvas.height;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if (!state || state.tankId !== FIREWORK_TANK_ID) return;

        const age = performance.now() - receivedAt;
        if (age > 250) return; // stale: render-state stream stopped
        const fov = state.fov;
        const size = state.size;
        if (!(fov > 0) || !(size > 0)) return;

        // diep.io world->screen scale: FOV * windowScaling, where
        // windowScaling = max(canvas.height/1080, canvas.width/1920).
        const screenScale = fov * Math.max(canvas.height / 1080, canvas.width / 1920);

        // Extrapolate briefly (stream is 25/s) so the barrels stay glued
        // to the WASM body between messages. Player and camera move
        // together, so extrapolating both keeps the offset stable.
        const dtTicks = Math.min(age / 40, 2);
        const x = state.x + (state.vx || 0) * dtTicks;
        const y = state.y + (state.vy || 0) * dtTicks;
        const cameraX = (state.cameraX ?? state.x) + (state.vx || 0) * dtTicks;
        const cameraY = (state.cameraY ?? state.y) + (state.vy || 0) * dtTicks;
        const angle = state.angle + angularVel * Math.min(age, 80);

        const cx = canvas.width / 2 + (x - cameraX) * screenScale;
        const cy = canvas.height / 2 + (y - cameraY) * screenScale;
        // SVG units -> screen px: body radius 50 svg = `size` world units.
        const unit = screenScale * size / 50;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);
        ctx.scale(unit, unit);
        ctx.fillStyle = "#999999";
        ctx.strokeStyle = "rgb(110, 110, 110)";
        ctx.lineWidth = 7.5;
        ctx.lineJoin = "round";
        for (const polygon of POLYGONS) {
            ctx.beginPath();
            ctx.moveTo(polygon[0][0], polygon[0][1]);
            for (let i = 1; i < polygon.length; i++) ctx.lineTo(polygon[i][0], polygon[i][1]);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
        // Reveal the WASM body (and its border) above the polygons.
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.arc(0, 0, 50, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
    requestAnimationFrame(draw);
})();
