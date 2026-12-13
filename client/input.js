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

window.setupInput = () => {
    window.input = {
        mouse: Module.exports.mouse,
        keyDown: Module.exports.keyDown,
        keyUp: Module.exports.keyUp,
        blur: Module.exports.resetKeys,
        wheel: Module.exports.mouseWheel,
        prevent_right_click: Module.exports.preventRightClick,
        flushInputHooks: Module.exports.flushInputHooks,
        print_convar_help: Module.exports.printConsoleHelp,
        should_prevent_unload: Module.exports.hasTank,
        get_convar: key => {
            const keyPtr = Module.allocateUTF8(key.toString());
            const res = Module.exports.getConvar(keyPtr);
            Module.exports.free(keyPtr);
            return res ? Module.UTF8ToString(res) : null;
        },
        set_convar: (key, val) => {
            const keyPtr = Module.allocateUTF8(key.toString());
            const valPtr = Module.allocateUTF8(val.toString());
            const res = Boolean(Module.exports.setConvar(keyPtr, valPtr));
            Module.exports.free(keyPtr);
            Module.exports.free(valPtr);
            return res;
        },
        execute: cmd => {
            const cmdPtr = Module.allocateUTF8(cmd.toString());
            Module.exports.execute(cmdPtr);
            Module.exports.free(cmdPtr);
        }
    };

    const onMouseWheel = e => window.input.wheel(e.wheelDelta / -120);

    /firefox/i.test(navigator.userAgent) ? document.addEventListener("DOMMouseScroll", onMouseWheel) : document.body.onmousewheel = onMouseWheel;

    let isTyping = false;
    let exitDialogOpen = false;

    const scale = window.localStorage.getItem("no_retina") ? 1 : window.devicePixelRatio;
    const canvas = document.getElementById("canvas");
    const loading = document.getElementById('loading');

    // Arena Closer idle barrel rotation, client side: WASM predicts the
    // local player's barrel from the local mouse position and overrides
    // the server angle, so server-side idle rotation only showed in
    // bullet direction, never in the on-screen barrel. While in AC form
    // (known via render-state, see loader.js) and the real mouse has been
    // still for ~1s, synthesize mouse positions rotating around screen
    // center at the server idle rate (0.03 rad/tick @25tps = 0.75 rad/s).
    // Synthetic positions call window.input.mouse directly (no DOM event),
    // so real mousemove below always stops synthesis immediately.
    let lastRealMouseMove = performance.now();
    let syntheticActive = false;
    let syntheticAngle = 0;
    let syntheticLastFrame = 0;

    canvas.onmousemove = e => {
        lastRealMouseMove = performance.now();
        syntheticActive = false;
        window.input.mouse(e.clientX * scale, e.clientY * scale);
    };

    const acIdleRotate = now => {
        requestAnimationFrame(acIdleRotate);

    // Purple boss position indicator, referencing the leader (first
    // place) arrow: a purple arrow pinned to the screen edge pointing
    // toward each boss while it is offscreen; hidden once the boss is
    // on screen. Positions/camera come via render-state (loader.js).
    // Pure DOM UI (no canvas overlay over tank rendering).
    const bossIndicatorBox = document.getElementById("bossIndicators");
    const bossArrows = [];
    const bossArrowEl = i => {
        if (!bossArrows[i]) {
            const el = document.createElement("div");
            el.className = "bossIndicator";
            el.innerHTML = '<svg width="44" height="44" viewBox="0 0 44 44">' +
                '<polygon points="40,22 10,7 17,22 10,37" fill="#BF7FF5" ' +
                'stroke="#8A5BB5" stroke-width="3" stroke-linejoin="round"/></svg>';
            bossIndicatorBox.appendChild(el);
            bossArrows[i] = el;
        }
        return bossArrows[i];
    };
    const bossIndicatorLoop = now => {
        requestAnimationFrame(bossIndicatorLoop);
        const bosses = window.__bossPositions || [];
        const fresh = now - (window.__renderStateAt || 0) < 500;
        let inGame = false;
        try { inGame = !!window.input.should_prevent_unload(); } catch { /* WASM not ready */ }
        const w = window.innerWidth, h = window.innerHeight;
        // World->screen scale: server view half-height is 720/FOV world
        // units at 1080p (Camera.updateView), i.e. 0.75*FOV px per unit.
        const scalePx = 0.75 * (window.__cameraFov || 0.44) * (h / 1080);
        bosses.forEach((boss, i) => {
            const el = bossArrowEl(i);
            const dx = (boss.x - (window.__cameraX || 0)) * scalePx;
            const dy = (boss.y - (window.__cameraY || 0)) * scalePx;
            const sx = w / 2 + dx, sy = h / 2 + dy;
            const onScreen = sx > 0 && sx < w && sy > 0 && sy < h;
            if (!fresh || !inGame || onScreen) { el.style.display = "none"; return; }
            const inset = 34;
            el.style.display = "block";
            el.style.left = Math.max(inset, Math.min(w - inset, sx)) + "px";
            el.style.top = Math.max(inset, Math.min(h - inset, sy)) + "px";
            el.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
            el.title = boss.name || "Boss";
        });
        for (let i = bosses.length; i < bossArrows.length; i++)
            bossArrows[i].style.display = "none";
    };
    requestAnimationFrame(bossIndicatorLoop);

        const inAcForm = !!window.__arenaCloserForm;
        const stateFresh = now - (window.__renderStateAt || 0) < 500;
        if (!inAcForm || !stateFresh || now - lastRealMouseMove < 1000) {
            syntheticActive = false;
            return;
        }
        if (!syntheticActive) {
            syntheticActive = true;
            // Start from the server's current barrel angle: no visual jump.
            syntheticAngle = window.__arenaCloserAngle || 0;
            syntheticLastFrame = now;
        }
        const dt = Math.min((now - syntheticLastFrame) / 1000, 0.1);
        syntheticLastFrame = now;
        syntheticAngle -= 0.25 * dt;
        const radius = Math.min(canvas.width, canvas.height) * 0.25;
        window.input.mouse(
            canvas.width / 2 + Math.cos(syntheticAngle) * radius,
            canvas.height / 2 + Math.sin(syntheticAngle) * radius
        );
    };
    requestAnimationFrame(acIdleRotate);
    
    canvas.onmousedown = e => {
        window.input.flushInputHooks();
        window.input.keyDown(e.button + 1);
    }

    canvas.onmouseup = e => {
        window.input.flushInputHooks();
        window.input.keyUp(e.button + 1);
    }

    window.onkeydown = e => {
        if (e.repeat) return;
        // Exit dialog open: Esc closes it; swallow other keys so the tank
        // does not move/fire (or toggle Arena Closer) while choosing.
        if (exitDialogOpen) {
            if (e.keyCode === 27) closeExitDialog();
            return;
        }
        // Secret: Space toggles 1:1 Arena Closer form via the render-state socket
        if (e.keyCode === 32 && !isTyping && window.__renderStateSocket?.readyState === WebSocket.OPEN) {
            window.__renderStateSocket.send(JSON.stringify({ type: "toggleArenaCloser" }));
        }
        window.input.flushInputHooks();
        if(e.keyCode >= 112 && e.keyCode <= 130 && e.keyCode !== 113) return;
        window.input.keyDown(e.keyCode);
        if(e.keyCode === 9 || !isTyping && e.ctrlKey && e.metaKey) e.preventDefault();
    }

    window.onkeyup = e => {
        if (exitDialogOpen) return;
        window.input.flushInputHooks();
        if(e.keyCode >= 112 && e.keyCode <= 130 && e.keyCode !== 113) return;
        window.input.keyUp(e.keyCode);
        if(e.keyCode === 9 || !isTyping && e.ctrlKey && e.metaKey) e.preventDefault();
    }

    canvas.onclick = window.onclick = () => window.input.flushInputHooks();

    canvas.ondragstart = e => e.preventDefault();

    canvas.oncontextmenu = e => window.input.prevent_right_click() ? e.preventDefault() : null;

    // Exit game menu (all modes): top-left exit button + confirm dialog
    // (markup/CSS in index.html). Visible only while the player has a tank
    // (hasTank), so it never shows on the main menu / death screen.
    const exitMenu = document.getElementById("exitMenu");
    const exitDialog = document.getElementById("exitDialog");

    function closeExitDialog() {
        exitDialogOpen = false;
        exitDialog.style.display = "none";
    }

    const openExitDialog = () => {
        exitDialogOpen = true;
        exitDialog.style.display = "block";
        window.input.blur(); // resetKeys: stop held movement/fire keys
    };

    // mousedown preventDefault keeps buttons unfocused, so Space afterwards
    // cannot re-trigger them (Space is the Arena Closer toggle); clicks on
    // the menu must not reach the canvas as fire input.
    for (const el of exitMenu.querySelectorAll("button")) {
        el.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); });
        el.addEventListener("touchstart", e => e.stopPropagation(), { passive: true });
    }
    exitMenu.addEventListener("mousedown", e => e.stopPropagation());

    document.getElementById("exitMenuButton").onclick = () =>
        exitDialogOpen ? closeExitDialog() : openExitDialog();
    document.getElementById("exitDialogClose").onclick = closeExitDialog;
    document.getElementById("exitCancel").onclick = closeExitDialog;
    document.getElementById("exitConfirm").onclick = () => {
        // Disconnect and return to the main menu. Closing the sockets lets
        // the server drop the tank immediately; reload then guarantees a
        // clean main menu (mode select) instead of a disconnected screen.
        try { window.__renderStateSocket?.close(); } catch { /* already closed */ }
        try { window.Game?.socket?.close(); } catch { /* already closed */ }
        setTimeout(() => window.location.reload(), 150);
    };

    setInterval(() => {
        let inGame = false;
        try { inGame = !!window.input.should_prevent_unload(); } catch { /* WASM not ready */ }
        exitMenu.style.display = inGame ? "block" : "none";
        if (!inGame && exitDialogOpen) closeExitDialog();
    }, 250);
    
    window.setLoadingStatus = str => loading.innerText = str;

    window.setTyping = val => isTyping = val;

    window.unscale = val => val / scale;

    window.onresize = () => {
        canvas.width = window.innerWidth * scale;
        canvas.height = window.innerHeight * scale;
    }

    window.onresize()
}
