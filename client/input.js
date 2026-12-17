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
        if (e.keyCode === 32 && !isTyping) {
            // Always HTTP: render socket can be OPEN yet unpaired
            // (token expired/ambiguous), silently swallowing the toggle.
            const mode = encodeURIComponent(window.__scoreMode || "");
            let own = (window.__ownName || "").trim();
            if (!own) { try { own = (localStorage.getItem("name") || "").trim(); } catch {} }
            fetch(`/api/arena-closer?mode=${mode}&name=${encodeURIComponent(own)}`, { cache: "no-store" }).catch(() => {});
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


    // Lobby MENU (main menu only): MENU -> 設定 -> 季節特效 無/聖誕節.
    // Per-client setting persisted in localStorage; loader.js applies
    // the gift palette + snow caps locally, server/other players
    // unaffected.
    const lobbyMenu = document.getElementById("lobbyMenu");
    const lobbyMenuToggle = document.getElementById("lobbyMenuToggle");
    const lobbyMenuPanel = document.getElementById("lobbyMenuPanel");
    const lobbySettingsPanel = document.getElementById("lobbySettingsPanel");
    const seasonalButtons = [...lobbyMenu.querySelectorAll(".seasonalButton")];
    const syncSeasonalButtons = () => {
        const current = window.__seasonalEffect || "none";
        for (const btn of seasonalButtons)
            btn.classList.toggle("selected", btn.dataset.seasonal === current);
    };
    const closeLobbyMenu = () => {
        lobbyMenuToggle.classList.remove("open");
        lobbyMenuToggle.setAttribute("aria-expanded", "false");
        lobbyMenuPanel.classList.remove("open");
        lobbySettingsPanel.classList.remove("open");
    };
    for (const el of lobbyMenu.querySelectorAll("button")) {
        el.addEventListener("mousedown", e => { e.preventDefault(); e.stopPropagation(); });
        el.addEventListener("touchstart", e => e.stopPropagation(), { passive: true });
    }
    lobbyMenu.addEventListener("mousedown", e => e.stopPropagation());
    lobbyMenuToggle.onclick = () => {
        const open = !lobbyMenuPanel.classList.contains("open")
            && !lobbySettingsPanel.classList.contains("open");
        closeLobbyMenu();
        if (open) {
            lobbyMenuToggle.classList.add("open");
            lobbyMenuToggle.setAttribute("aria-expanded", "true");
            lobbyMenuPanel.classList.add("open");
        }
        lobbyMenuToggle.blur();
    };
    document.getElementById("lobbySettingsButton").onclick = e => {
        lobbyMenuPanel.classList.remove("open");
        lobbySettingsPanel.classList.add("open");
        syncSeasonalButtons();
        e.currentTarget.blur();
    };
    for (const btn of seasonalButtons) {
        btn.onclick = () => {
            if (typeof window.__setSeasonalEffect === "function")
                window.__setSeasonalEffect(btn.dataset.seasonal);
            syncSeasonalButtons();
            btn.blur();
        };
    }
    syncSeasonalButtons();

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

    // Sandbox bot/practice menus (markup/CSS in index.html): toggle
    // buttons expand a count slider (0-19) / practice mode options via
    // the render-state socket; the server clamps and
    // ignores it outside Sandbox, and streams the real count back as
    // window.__botCount (loader.js) so the panel stays in sync.
    const botMenu = document.getElementById("botMenu");
    const botMenuCount = document.getElementById("botMenuCount");
    const botMenuSlider = document.getElementById("botMenuSlider");
    let botSliderDragging = false;
    const sendBotCount = value => {
        const next = Math.max(0, Math.min(19, Math.round(value)));
        botMenuCount.textContent = String(next);
        if (next === window.__botCount) return;
        // Always HTTP: render socket can be OPEN but unpaired and
        // swallow the message (bots never spawned).
        const name = encodeURIComponent((window.__ownName || localStorage.getItem("name") || "").trim());
        window.__botCount = next;
        window.__panelSyncHoldUntil = Date.now() + 2500;
        fetch(`/api/bots?name=${name}&count=${next}`, { cache: "no-store" })
            .then(r => r.json())
            .then(d => { if (typeof d.count === "number") window.__botCount = d.count; })
            .catch(() => {});
    };
    // Keep panel mouse/touch out of the canvas fire/aim handlers, but do
    // not preventDefault: the slider needs native drag behaviour.
    for (const type of ["mousedown", "mouseup", "click", "touchstart", "touchmove", "touchend"]) {
        botMenu.addEventListener(type, e => e.stopPropagation(), { passive: true });
    }
    botMenuSlider.addEventListener("pointerdown", () => { botSliderDragging = true; });
    const endBotSliderDrag = () => {
        botSliderDragging = false;
        botMenuSlider.blur(); // Space/WASD must go back to the game
    };
    botMenuSlider.addEventListener("pointerup", endBotSliderDrag);
    botMenuSlider.addEventListener("pointercancel", endBotSliderDrag);
    botMenuSlider.addEventListener("input", () => sendBotCount(Number(botMenuSlider.value)));
    botMenuSlider.addEventListener("change", endBotSliderDrag);
    // Toggle buttons (機器人 / 練習模式), collapsed by default: click
    // expands the panel below; opening one closes the other.
    const botMenuToggle = document.getElementById("botMenuToggle");
    const botMenuPanel = document.getElementById("botMenuPanel");
    const practiceMenuToggle = document.getElementById("practiceMenuToggle");
    const practiceMenu = document.getElementById("practiceMenu");
    const practiceMenuCurrent = document.getElementById("practiceMenuCurrent");
    const setMenuOpen = (toggle, panel, open) => {
        toggle.classList.toggle("open", open);
        toggle.setAttribute("aria-expanded", String(open));
        panel.classList.toggle("open", open);
    };
    const closeBotMenus = () => {
        setMenuOpen(botMenuToggle, botMenuPanel, false);
        setMenuOpen(practiceMenuToggle, practiceMenu, false);
    };
    for (const [toggle, panel, otherToggle, otherPanel] of [
        [botMenuToggle, botMenuPanel, practiceMenuToggle, practiceMenu],
        [practiceMenuToggle, practiceMenu, botMenuToggle, botMenuPanel],
    ]) {
        // mousedown preventDefault keeps the button unfocused, so Space
        // afterwards cannot re-trigger it (Arena Closer toggle).
        toggle.addEventListener("mousedown", e => e.preventDefault());
        toggle.onclick = () => {
            const open = !panel.classList.contains("open");
            setMenuOpen(otherToggle, otherPanel, false);
            setMenuOpen(toggle, panel, open);
            toggle.blur();
        };
    }
    // Practice mode options: buttons set the mode via render-state;
    // server streams it back as window.__practiceMode (loader.js) so
    // selection and the toggle label stay in sync.
    const practiceButtons = [...botMenu.querySelectorAll(".practiceModeButton")];
    const syncPracticeButtons = () => {
        const mode = window.__practiceMode || "none";
        for (const btn of practiceButtons) {
            const selected = btn.dataset.practiceMode === mode;
            btn.classList.toggle("selected", selected);
            if (selected) practiceMenuCurrent.textContent = btn.textContent;
        }
    };
    for (const btn of practiceButtons) {
        // mousedown preventDefault keeps buttons unfocused, so Space
        // afterwards cannot re-trigger them (Arena Closer toggle).
        btn.addEventListener("mousedown", e => e.preventDefault());
        btn.onclick = () => {
            const mode = btn.dataset.practiceMode;
            setMenuOpen(practiceMenuToggle, practiceMenu, false);
            if (mode === window.__practiceMode) { btn.blur(); return; }
            window.__practiceMode = mode; // optimistic; server confirms
            syncPracticeButtons();
            const name = encodeURIComponent((window.__ownName || localStorage.getItem("name") || "").trim());
            window.__panelSyncHoldUntil = Date.now() + 2500;
            fetch(`/api/practice?name=${name}&mode=${encodeURIComponent(mode)}`, { cache: "no-store" })
                .then(r => r.json())
                .then(d => { if (typeof d.mode === "string") { window.__practiceMode = d.mode; syncPracticeButtons(); } })
                .catch(() => {});
            btn.blur();
        };
    }
    botMenuSlider.addEventListener("keydown", e => {
        // Arrow/Home/End adjust the slider natively; keep them out of
        // game movement. Any other key blurs and falls through to game.
        if ([37, 38, 39, 40, 36, 35].includes(e.keyCode)) e.stopPropagation();
        else botMenuSlider.blur();
    });

    setInterval(() => {
        let inGame = false;
        try { inGame = !!window.input.should_prevent_unload(); } catch { /* WASM not ready */ }
        exitMenu.style.display = inGame ? "block" : "none";
        lobbyMenu.style.display = inGame ? "none" : "block";
        if (inGame) closeLobbyMenu();
        if (!inGame && exitDialogOpen) closeExitDialog();
        const inSandbox = inGame && window.__scoreMode === "sandbox";
        botMenu.style.display = inSandbox ? "flex" : "none";
        if (!inSandbox) closeBotMenus();
        if (inSandbox) syncPracticeButtons();
        if (inSandbox && Date.now() > (window.__panelSyncHoldUntil || 0)
                && Date.now() - (window.__panelSyncAt || 0) > 1000) {
            window.__panelSyncAt = Date.now();
            fetch("/api/sandbox-state", { cache: "no-store" })
                .then(r => r.json())
                .then(d => {
                    if (typeof d.botCount === "number") window.__botCount = d.botCount;
                    if (typeof d.practiceMode === "string") window.__practiceMode = d.practiceMode;
                }).catch(() => {});
        }
        if (inSandbox && typeof window.__botCount === "number" && !botSliderDragging) {
            botMenuCount.textContent = String(window.__botCount);
            botMenuSlider.value = String(window.__botCount);
        }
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
