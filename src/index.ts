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

import * as fs from "fs";
import { randomBytes } from "crypto";
import { App, SHARED_COMPRESSOR, WebSocket, WebSocketBehavior } from "uWebSockets.js";
import Client, { ClientWrapper } from "./Client";
import * as config from "./config"
import * as util from "./util";
import GameServer from "./Game";
import TankDefinitions from "./Const/TankDefinitions";
import Achievements from "./Const/Achievements";
import { commandDefinitions } from "./Const/Commands";
import { ColorsHexCode, EntityTags } from "./Const/Enums";

import FFAArena from "./Gamemodes/FFA";
import Teams2Arena from "./Gamemodes/Team2";
import Teams4Arena from "./Gamemodes/Team4";
import DominationArena from "./Gamemodes/Domination";
import MothershipArena from "./Gamemodes/Mothership";
import MazeArena from "./Gamemodes/Maze";
import TagArena from "./Gamemodes/Tag";
import SurvivalArena from "./Gamemodes/Survival";
import SandboxArena from "./Gamemodes/Sandbox";

const PORT = config.serverPort;
const ENABLE_API = config.enableApi && config.apiLocation;
const ENABLE_CLIENT = config.enableClient && config.clientLocation && fs.existsSync(config.clientLocation);

if (ENABLE_API) util.log(`Rest API hosting is enabled and is now being hosted at /${config.apiLocation}`);
if (ENABLE_CLIENT) util.log(`Client hosting is enabled and is now being hosted from ${config.clientLocation}`);

export const bannedClients = new Set<string>();
const connections = new Map<string, number>();
const allClients = new Set<Client>();
const app = App({});

// Render State Bridge (test): one-time server-issued tokens pairing a game
// Client with a read-only render-state WebSocket. Tokens are never logged.
interface RenderPairing {
    client: Client | null;
    renderWs: any | null;
    timer: ReturnType<typeof setInterval> | null;
    expiry: ReturnType<typeof setTimeout> | null;
    consumed: boolean;
    seq: number;
    lastSentAt: number;
    lastScoreSig: string;
    /** Seasonal setting received before pairing completed (see message handler). */
    pendingSeasonalChristmas: boolean | null;
}
const renderPairings = new Map<string, RenderPairing>();
const renderPairingByClient = new Map<Client, RenderPairing>();

function startRenderStream(pairing: RenderPairing) {
    if (!pairing.client || !pairing.renderWs || pairing.timer) return;
    // Poll at 10ms but only send on score change or every 40ms: the
    // old fixed 40ms interval was unsynchronized with the 40ms game
    // tick, adding up to a full extra tick of score delay on top of
    // the WASM client's own score-counting animation.
    pairing.timer = setInterval(() => {
        const cam: any = (pairing.client as any)?.camera;
        const player: any = cam?.cameraData?.values?.player;
        const body: any = player?.rootParent ?? player;
        if (!body?.positionData?.values) return;
        // Raw scoreboard scores: client needs them to format "1.00m"
        // (1005000 -> 1.00m, 1005001 -> 1.01m); WASM text is only "1.0m".
        const arenaEntity: any = (pairing.client as any)?.game?.arena;
        const arena: any = arenaEntity?.arenaData?.values;
        const scoreboard = arena
            ? Array.from({ length: arena.scoreboardAmount || 0 }, (_, i) => ({
                name: arena.scoreboardNames.values[i],
                score: arena.scoreboardScores.values[i]
            }))
            : [];
        // Live player scores for the above-tank and leaderboard text:
        // the arena scoreboard snapshot above now refreshes every tick
        // (scoreboardUpdateInterval = 1), but it reaches the client on
        // the game socket while this stream is a separate socket, so
        // arrival order vs the WASM-drawn text is not guaranteed.
        // Matching "1.0m" against a stale snapshot after a
        // boss kill (0.99m -> 1.02m) formatted the old 0.99m above the tank
        // because 990k also rounds to "1.0". Send every alive player's
        // current scoreData each render tick (40ms) so the client can
        // match above-tank text against live values. Names/scores only,
        // no positions; scores are already public above tanks/leaderboard.
        let players: { name: string, score: number }[] = [];
        try {
            if (typeof arenaEntity?.getAlivePlayers === "function") {
                players = arenaEntity.getAlivePlayers()
                    .map((p: any) => ({ name: p.nameData?.values?.name ?? "", score: p.scoreData?.values?.score ?? 0 }))
                    .filter((p: any) => typeof p.score === "number")
                    .sort((a: any, b: any) => b.score - a.score)
                    .slice(0, 50);
            }
        } catch { /* arena mid-teardown; client falls back to scoreboard */ }
        const scoreSig = players.map(p => `${p.name}:${p.score}`).join("|")
            + `#${body.scoreData?.values?.score ?? ""}#${body.arenaCloserForm ? 1 : 0}`;
        const now = Date.now();
        if (scoreSig === pairing.lastScoreSig && now - pairing.lastSentAt < 40) return;
        pairing.lastScoreSig = scoreSig;
        pairing.lastSentAt = now;
        try {
            pairing.renderWs.send(JSON.stringify({
                tick: ++pairing.seq,
                tankId: cam.cameraData.values.tank,
                x: body.positionData.values.x,
                y: body.positionData.values.y,
                angle: body.positionData.values.angle,
                level: cam.cameraData.values.level,
                cameraX: cam.cameraData.values.cameraX,
                cameraY: cam.cameraData.values.cameraY,
                fov: cam.cameraData.values.FOV,
                size: body.physicsData?.values?.size ?? 50,
                vx: body.velocity?.x ?? 0,
                vy: body.velocity?.y ?? 0,
                arenaCloser: !!body.arenaCloserForm,
                // Server ack of the seasonal setting: client resends
                // setSeasonalEffect until this matches its local value.
                seasonalChristmas: !!(pairing.client as any)?.seasonalChristmas,
                // Above own tank shows scoreData; camera score is the HUD.
                // They normally agree, but prefer scoreData for matching.
                score: typeof body.scoreData?.values?.score === "number"
                    ? body.scoreData.values.score
                    : cam.cameraData.values.score,
                name: body.nameData?.values?.name ?? "",
                // Sandbox AI bot count, so the panel stays in sync.
                botCount: typeof arenaEntity?.getBotCount === "function" ? arenaEntity.getBotCount() : null,
                practiceMode: typeof arenaEntity?.getDisplayPracticeMode === "function" ? arenaEntity.getDisplayPracticeMode()
                    : typeof arenaEntity?.getPracticeMode === "function" ? arenaEntity.getPracticeMode() : null,
                scoreboard,
                players
            }));
        } catch { /* socket closing; close handler cleans up */ }
    }, 10); // poll 100/s, send on score change or 25/s heartbeat
}

function cleanupRenderPairing(token: string | null, pairing: RenderPairing) {
    if (token) renderPairings.delete(token);
    if (pairing.client) renderPairingByClient.delete(pairing.client);
    if (pairing.timer) clearInterval(pairing.timer);
    if (pairing.expiry) clearTimeout(pairing.expiry);
    pairing.timer = null;
    pairing.expiry = null;
}

function applyPendingSeasonal(pairing: RenderPairing) {
    if (pairing.client && pairing.pendingSeasonalChristmas !== null) {
        pairing.client.setSeasonalEffect(pairing.pendingSeasonalChristmas);
        pairing.pendingSeasonalChristmas = null;
    }
}
app.ws("/render-state", {
    upgrade: (res: any, req: any, context: any) => { res.upgrade({ token: new URLSearchParams(req.getQuery()).get("token") || "" }, req.getHeader('sec-websocket-key'), req.getHeader('sec-websocket-protocol'), req.getHeader('sec-websocket-extensions'), context); },
    open: (ws: any) => {
        const token = ws.getUserData().token as string;
        const pairing = renderPairings.get(token);
        // Unknown, expired, already-consumed, or duplicate render socket.
        if (!pairing || pairing.consumed || pairing.renderWs) return ws.close();
        pairing.renderWs = ws;
        ws.getUserData().pairing = pairing;
        ws.getUserData().token = token;
        if (!pairing.client) {
            // Reconnect path: game socket opened before/without a token
            // (or the render socket dropped and the client fetched a
            // fresh token). Bind to the sole unpaired client from the
            // same IP; ambiguous (shared NAT, several unpaired) waits
            // for a game-socket bind instead of guessing.
            const ip = Buffer.from(ws.getRemoteAddressAsText()).toString();
            const unpaired = [...allClients].filter(c =>
                !renderPairingByClient.has(c)
                && (c as any).ws?.getUserData?.().ipAddress === ip);
            if (unpaired.length === 1) {
                pairing.client = unpaired[0];
                renderPairingByClient.set(unpaired[0], pairing);
                applyPendingSeasonal(pairing);
            }
        }
        if (pairing.client) {
            // Game client already bound: consume the token now.
            pairing.consumed = true;
            renderPairings.delete(token);
            if (pairing.expiry) clearTimeout(pairing.expiry);
            pairing.expiry = null;
            applyPendingSeasonal(pairing);
            startRenderStream(pairing);
        }
        // Otherwise wait for the game WebSocket to bind; the 30s expiry
        // timer closes this socket if pairing never completes. The token
        // is not consumed early.
    },
    message: (ws: any, message: ArrayBuffer) => {
        // Only accepted client->server render-state message: secret Space-key toggle.
        try {
            const data = JSON.parse(Buffer.from(message).toString());
            const pairing = ws.getUserData().pairing as RenderPairing | undefined;
            if (pairing?.consumed && pairing.client && data?.type === "toggleArenaCloser") pairing.client.toggleArenaCloser();
            // Sandbox AI bot panel: set bot count (server clamps 0-8 and
            // ignores it outside Sandbox).
            if (pairing?.consumed && pairing.client && data?.type === "setBotCount"
                && typeof data.count === "number") pairing.client.setSandboxBotCount(data.count);
            // Sandbox practice mode menu (server validates + ignores
            // it outside Sandbox).
            // Seasonal setting: the client sends this on render-socket
            // open, which can race the game socket bind -- pairing may
            // not be consumed/client-bound yet. The old handler required
            // consumed+client and silently DROPPED it, so the server
            // kept seasonalChristmas=false and Camera never sent candy
            // discs (shapes are client-side, so they still worked).
            // Queue it on the pairing and apply on bind instead.
            if (pairing && data?.type === "setSeasonalEffect"
                && typeof data.christmas === "boolean") {
                if (pairing.client) pairing.client.setSeasonalEffect(data.christmas);
                else pairing.pendingSeasonalChristmas = data.christmas;
            }
            if (pairing?.consumed && pairing.client && data?.type === "setPracticeMode"
                && typeof data.mode === "string") pairing.client.setSandboxPracticeMode(data.mode);
        } catch (e) { util.log("render-state message error: " + (e as Error)?.stack); }
    },
    close: (ws: any) => {
        const pairing = ws.getUserData().pairing as RenderPairing | undefined;
        if (!pairing) return;
        if (pairing.timer) clearInterval(pairing.timer);
        pairing.timer = null;
        pairing.renderWs = null;
        // A consumed pairing ends with its render socket; an unconsumed
        // one may still be claimed once before expiry.
        if (pairing.consumed) {
            cleanupRenderPairing(null, pairing);
        }
    }
} as any);
app.get("/render-token", (res: any, req: any) => {
    res.onAborted(()=>{});
    const token = randomBytes(32).toString("hex");
    const pairing: RenderPairing = { client: null, renderWs: null, timer: null, expiry: null, consumed: false, seq: 0, lastSentAt: 0, lastScoreSig: "", pendingSeasonalChristmas: null };
    pairing.expiry = setTimeout(() => {
        try { pairing.renderWs?.close(); } catch { /* already closed */ }
        cleanupRenderPairing(token, pairing);
    }, 30_000);
    renderPairings.set(token, pairing);
    res.writeHeader("Cache-Control", "no-store");
    res.writeHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ token }));
});
app.ws("/*", {
    compression: SHARED_COMPRESSOR,
    sendPingsAutomatically: true,
    maxPayloadLength: config.wssMaxMessageSize,
    idleTimeout: 10,
    upgrade: (res: any, req: any, context: any) => {
        res.upgrade({ client: null, ipAddress: "", gamemode: req.getUrl().slice(1), renderToken: new URLSearchParams(req.getQuery()).get('renderToken')||'' } as any,
            req.getHeader('sec-websocket-key'),
            req.getHeader('sec-websocket-protocol'),
            req.getHeader('sec-websocket-extensions'),
            context);
    },
    open: (ws: WebSocket<ClientWrapper>) => {
        const ipAddress = Buffer.from(ws.getRemoteAddressAsText()).toString();
        let conns = 0;
        if (connections.has(ipAddress)) conns = connections.get(ipAddress) as number;
        if (conns >= config.connectionsPerIp || bannedClients.has(ipAddress)) {
            return ws.close();
        }
        connections.set(ipAddress, conns + 1);
        const game = GameServer.games.find(({ gamemode }) => gamemode === ws.getUserData().gamemode);
        if (!game) {
            return ws.close();
        }
        const client = new Client(ws, game);
        allClients.add(client);
        ws.getUserData().ipAddress = ipAddress;
        ws.getUserData().client = client;
        const renderToken = (ws.getUserData() as any).renderToken as string;
        const pairing = renderToken ? renderPairings.get(renderToken) : undefined;
        if (pairing && !pairing.client && !pairing.consumed) {
            pairing.client = client;
            renderPairingByClient.set(client, pairing);
            if (pairing.renderWs) {
                pairing.consumed = true;
                renderPairings.delete(renderToken);
                if (pairing.expiry) clearTimeout(pairing.expiry);
                pairing.expiry = null;
                applyPendingSeasonal(pairing);
                startRenderStream(pairing);
            }
        }
    },
    message: (ws: WebSocket<ClientWrapper>, message, isBinary) => {
        const {client} = ws.getUserData();
        if (!client) throw new Error("Unexistant client for websocket");
        client.onMessage(message, isBinary);
    },
    close: (ws: WebSocket<ClientWrapper>, code, message) => {
        const {client, ipAddress} = ws.getUserData();
        if (client) {
            const pairing = renderPairingByClient.get(client);
            if (pairing) {
                try { pairing.renderWs?.close(); } catch { /* already closed */ }
                cleanupRenderPairing(null, pairing);
                // Also drop any still-unconsumed token entry for this client.
                for (const [token, entry] of renderPairings) if (entry === pairing) renderPairings.delete(token);
            }
            connections.set(ipAddress, connections.get(ipAddress) as number - 1);
            client.onClose(code, message);
            allClients.delete(client);
        }
    }
} as WebSocketBehavior<ClientWrapper>);

app.get("/*", (res, req) => {
    util.saveToVLog("Incoming request to " + req.getUrl());
    res.onAborted(() => {});
    res.writeHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    if (ENABLE_API && req.getUrl().startsWith(`/${config.apiLocation}`)) {
        switch (req.getUrl().slice(config.apiLocation.length + 1)) {
            case "/":
                res.writeStatus("200 OK").end();
                return;
            case "/tanks":
                res.writeStatus("200 OK").end(JSON.stringify(TankDefinitions));
                return;
            case "/servers":
                res.writeStatus("200 OK").end(JSON.stringify(GameServer.games.map(({ gamemode, name }) => ({ gamemode, name }))));
                return;
            case "/commands":
                res.writeStatus("200 OK").end(JSON.stringify(config.enableCommands ? Object.values(commandDefinitions) : []));
                return;
            case "/colors":
                res.writeStatus("200 OK").end(JSON.stringify(ColorsHexCode));
                return;
            case "/achievements":
                res.writeStatus("200 OK").end(JSON.stringify(Achievements));
                return;
            case "/scores": {
                // Exact raw scores over plain HTTP, no render-state
                // pairing. The paired render socket proved unreliable
                // in production (30s token expiry while sitting in the
                // menu; reconnect binding ambiguous when two windows
                // share one IP), and without raw scores the client
                // pads the WASM 0.1m text ("1.3m" -> "1.30m"), so the
                // display only updated every 100k instead of every
                // 5001 (0.01m). Scores are already public above tanks
                // and on the leaderboard. ?mode=<gamemode> for one
                // arena; no/unknown mode merges every arena.
                const mode = new URLSearchParams(req.getQuery()).get("mode") || "";
                const games = GameServer.games.filter(g => g.gamemode === mode);
                const selected = games.length > 0 ? games : GameServer.games;
                const players: { name: string, score: number, mode: string }[] = [];
                const scoreboard: { name: string, score: number, mode: string }[] = [];
                for (const game of selected) {
                    const arenaEntity: any = game.arena;
                    try {
                        for (const p of arenaEntity.getAlivePlayers())
                            players.push({ name: p.nameData?.values?.name ?? "", score: p.scoreData?.values?.score ?? 0, mode: game.gamemode });
                    } catch { /* arena mid-teardown */ }
                    const arena: any = arenaEntity?.arenaData?.values;
                    if (arena) for (let i = 0; i < (arena.scoreboardAmount || 0); i++)
                        scoreboard.push({ name: arena.scoreboardNames.values[i], score: arena.scoreboardScores.values[i], mode: game.gamemode });
                }
                players.sort((a, b) => b.score - a.score);
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({ mode: games.length > 0 ? mode : "", players: players.slice(0, 50), scoreboard }));
                return;
            }
            case "/seasonal": {
                // Seasonal setting over plain HTTP, bypassing render
                // pairing (same rationale as /scores: pairing fails
                // in production and serverAck stayed null). Match by
                // mode+name; fallback to same-IP clients in the mode
                // (name is only known client-side after spawn/render).
                const params = new URLSearchParams(req.getQuery());
                const mode = params.get("mode") || "";
                const name = (params.get("name") || "").trim();
                const christmas = params.get("effect") === "christmas";
                const ip = Buffer.from(res.getRemoteAddressAsText()).toString();
                const inMode = [...allClients].filter(c => !mode || c.game.gamemode === mode);
                const clientName = (c: Client) =>
                    ((c.camera?.cameraData.values.player as any)?.nameData?.values?.name ?? "").trim();
                let matched = name ? inMode.filter(c => clientName(c) === name) : [];
                if (matched.length === 0)
                    matched = inMode.filter(c => (c as any).ws?.getUserData?.().ipAddress === ip);
                for (const c of matched) c.setSeasonalEffect(christmas);
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({
                    ok: true, ack: christmas, matched: matched.length,
                    mode, effect: christmas ? "christmas" : "none"
                }));
                return;
            }
            case "/bots": {
                // Sandbox bot count over HTTP: the render-state socket
                // can be OPEN but unpaired and swallow panel messages
                // (same failure as the AC toggle), so the panel always
                // uses HTTP now.
                const params = new URLSearchParams(req.getQuery());
                const name = (params.get("name") || "").trim();
                const count = parseInt(params.get("count") || "");
                const ip = Buffer.from(res.getRemoteAddressAsText()).toString();
                const inMode = [...allClients].filter(c => c.game.gamemode === "sandbox");
                const clientName = (c: Client) =>
                    ((c.camera?.cameraData.values.player as any)?.nameData?.values?.name ?? "").trim();
                let matched = name ? inMode.filter(c => clientName(c) === name) : [];
                if (matched.length === 0) {
                    const sameIp = inMode.filter(c => (c as any).ws?.getUserData?.().ipAddress === ip);
                    if (sameIp.length === 1) matched = sameIp;
                }
                let applied: number | null = null;
                if (matched.length && isFinite(count)) {
                    applied = (matched[0] as any).setSandboxBotCount(count);
                }
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({ ok: true, matched: matched.length, count: applied }));
                return;
            }
            case "/bosses": {
                // Light-purple boss direction indicator (client overlay):
                // viewer camera + alive boss positions, polled 4x/s.
                const params = new URLSearchParams(req.getQuery());
                const mode = params.get("mode") || "";
                const name = (params.get("name") || "").trim();
                const ip = Buffer.from(res.getRemoteAddressAsText()).toString();
                const inMode = [...allClients].filter(c => !mode || c.game.gamemode === mode);
                const clientName = (c: Client) =>
                    ((c.camera?.cameraData.values.player as any)?.nameData?.values?.name ?? "").trim();
                let matched = name ? inMode.filter(c => clientName(c) === name) : [];
                if (matched.length === 0) {
                    const sameIp = inMode.filter(c => (c as any).ws?.getUserData?.().ipAddress === ip);
                    if (sameIp.length === 1) matched = sameIp;
                }
                const viewer: any = matched[0];
                const cam = viewer?.camera?.cameraData?.values;
                const bosses: any[] = [];
                if (viewer) {
                    const entities = viewer.game.entities.inner;
                    for (let i = 0; i <= viewer.game.entities.lastId; ++i) {
                        const e: any = entities[i];
                        if (!e || e.hash === 0 || !(e.entityTags & EntityTags.isBoss)) continue;
                        if (e.deletionAnimation || (e.healthData?.values?.health ?? 0) <= 0) continue;
                        bosses.push({
                            name: e.nameData?.values?.name || "Boss",
                            x: e.positionData.values.x,
                            y: e.positionData.values.y,
                        });
                    }
                }
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({
                    ok: true, matched: matched.length,
                    camera: cam ? { x: cam.cameraX, y: cam.cameraY, fov: cam.FOV } : null,
                    bosses,
                }));
                return;
            }
            case "/candy-entities": {
                // Smooth client-overlay candy pinwheel: positions of
                // alive player tanks for the matched viewer. Server
                // child-entity blades looked serrated/ugly (user
                // verdict), so the client draws a real pinwheel path.
                const params = new URLSearchParams(req.getQuery());
                const mode = params.get("mode") || "";
                const name = (params.get("name") || "").trim();
                const ip = Buffer.from(res.getRemoteAddressAsText()).toString();
                const inMode = [...allClients].filter(c => !mode || c.game.gamemode === mode);
                const clientName = (c: Client) =>
                    ((c.camera?.cameraData.values.player as any)?.nameData?.values?.name ?? "").trim();
                let matched = name ? inMode.filter(c => clientName(c) === name) : [];
                if (matched.length === 0) {
                    const sameIp = inMode.filter(c => (c as any).ws?.getUserData?.().ipAddress === ip);
                    if (sameIp.length === 1) matched = sameIp;
                }
                const viewer: any = matched[0];
                const cam = viewer?.camera?.cameraData?.values;
                const arenaEntity: any = viewer?.game?.arena;
                let entities: any[] = [];
                try {
                    const viewerTeam = cam?.player?.relationsData?.values?.team;
                    entities = arenaEntity.getAlivePlayers()
                        .filter((p: any) => p.definition?.name !== "Decade" && p.styleData.values.opacity > 0.05)
                        .map((p: any) => {
                            let color = p.styleData.values.color;
                            if (color === 2 && p.relationsData.values.team !== viewerTeam) color = 15; // Tank -> EnemyTank
                            return {
                                id: p.id,
                                x: p.positionData.values.x,
                                y: p.positionData.values.y,
                                size: p.physicsData.values.size,
                                angle: p.positionData.values.angle,
                                opacity: p.styleData.values.opacity,
                                variant: Math.abs(p.id) % 3,
                                color: ColorsHexCode[color as keyof typeof ColorsHexCode] ?? 0x00B2E1,
                            };
                        });
                } catch { /* arena mid-teardown */ }
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({
                    ok: true, matched: matched.length,
                    camera: cam ? { x: cam.cameraX, y: cam.cameraY, fov: cam.FOV } : null,
                    entities,
                }));
                return;
            }
            case "/set-score": {
                // Sandbox-only score setter for boundary testing
                // (sandbox already has godmode/level cheats).
                const params = new URLSearchParams(req.getQuery());
                const mode = params.get("mode") || "";
                const name = (params.get("name") || "").trim();
                const score = parseInt(params.get("score") || "");
                const ip = Buffer.from(res.getRemoteAddressAsText()).toString();
                const inMode = [...allClients].filter(c => c.game.gamemode === "sandbox" && (!mode || mode === "sandbox"));
                const clientName = (c: Client) =>
                    ((c.camera?.cameraData.values.player as any)?.nameData?.values?.name ?? "").trim();
                let matched = name ? inMode.filter(c => clientName(c) === name) : [];
                if (matched.length === 0) {
                    const sameIp = inMode.filter(c => (c as any).ws?.getUserData?.().ipAddress === ip);
                    if (sameIp.length === 1) matched = sameIp;
                }
                if (isFinite(score)) for (const c of matched) c.camera?.setScore(score);
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({ ok: true, matched: matched.length, score }));
                return;
            }
            case "/arena-closer": {
                // AC toggle over plain HTTP when render-state pairing
                // failed (space only fired; pairing token expiry /
                // same-IP ambiguity). Match by mode+name; same-IP
                // fallback only when exactly one client matches, so a
                // shared IP cannot toggle someone else's form.
                const params = new URLSearchParams(req.getQuery());
                const mode = params.get("mode") || "";
                const name = (params.get("name") || "").trim();
                const ip = Buffer.from(res.getRemoteAddressAsText()).toString();
                const inMode = [...allClients].filter(c => !mode || c.game.gamemode === mode);
                const clientName = (c: Client) =>
                    ((c.camera?.cameraData.values.player as any)?.nameData?.values?.name ?? "").trim();
                let matched = name ? inMode.filter(c => clientName(c) === name) : [];
                if (matched.length === 0) {
                    const sameIp = inMode.filter(c => (c as any).ws?.getUserData?.().ipAddress === ip);
                    if (sameIp.length === 1) matched = sameIp;
                }
                for (const c of matched) c.toggleArenaCloser();
                res.writeHeader("Content-Type", "application/json");
                res.writeStatus("200 OK").end(JSON.stringify({ ok: true, matched: matched.length, mode }));
                return;
            }
        }
    }

    if (ENABLE_CLIENT) {
        let file: string | null = null;
        let contentType = "text/html"
        switch (req.getUrl()) {
            case "/":
                file = config.clientLocation + "/index.html";
                contentType = "text/html";
                break;
            case "/loader.js":
                file = config.clientLocation + "/loader.js";
                contentType = "application/javascript";
                break;
            case "/input.js":
                file = config.clientLocation + "/input.js";
                contentType = "application/javascript";
                break;
            case "/dma.js":
                file = config.clientLocation + "/dma.js";
                contentType = "application/javascript";
                break;
            case "/config.js":
                file = config.clientLocation + "/config.js";
                contentType = "application/javascript";
                break;
                contentType = "application/javascript";
                break;
        }

        res.writeHeader("Content-Type", contentType + "; charset=utf-8");

        if (file && fs.existsSync(file)) {
            res.writeStatus("200 OK").end(fs.readFileSync(file));
            return;
        }

        res.writeStatus("404 Not Found").end(fs.readFileSync(config.clientLocation + "/404.html"));
        return;
    }
});

app.listen(PORT, (success) => {
    if (!success) throw new Error("Server failed");

    util.log(`Listening on port ${PORT}`);

    // RULES(0): No two game servers should share the same endpoint
    //
    // NOTES(0): As of now, both servers run on the same process (and thread) here
    const ffa = new GameServer(FFAArena, "FFA");
    const survival = new GameServer(SurvivalArena, "Survival");
    const teams2 = new GameServer(Teams2Arena, "2 Teams");
    const teams4 = new GameServer(Teams4Arena, "4 Teams");
    const domination = new GameServer(DominationArena, "Domination");
    const maze = new GameServer(MazeArena, "Maze");
    const tag = new GameServer(TagArena, "Tag");
    const sandbox = new GameServer(SandboxArena, "Sandbox");
    const mothership = new GameServer(MothershipArena, "Mothership");

    util.saveToLog("Servers up", "All servers booted up.", 0x37F554);
    util.log("Dumping endpoint -> gamemode routing table");
    for (const game of GameServer.games) console.log("> " + `localhost:${config.serverPort}/${game.gamemode}`.padEnd(40, " ") + " -> " + game.name);
});

process.on("uncaughtException", (error) => {
    util.saveToLog("Uncaught Exception", '```\n' + error.stack + '\n```', 0xFF0000);

    throw error;
});
