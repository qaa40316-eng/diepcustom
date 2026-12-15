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

import GameServer from "../Game";
import ArenaEntity, { ArenaState } from "../Native/Arena";

import ShapeManager from "../Misc/ShapeManager";
import SandboxBots, { SandboxPracticeMode } from "../Misc/SandboxBots";
import Client from "../Client";
import TankBody from "../Entity/Tank/TankBody";
import { ArenaFlags, ValidScoreboardIndex } from "../Const/Enums";
import { tps } from "../config";

/** Arena size of the real 2 Teams / 4 Teams / Tag modes (11150 x 2). */
const PRACTICE_ARENA_SIZE = 22300;
/** Tag shrink, same as the real Tag mode. */
const TAG_SHRINK_AMOUNT = 100;
const TAG_SHRINK_INTERVAL = 15 * tps;
const TAG_MIN_SIZE = 6600;

/**
 * Manage shape count
 */
export class SandboxShapeManager extends ShapeManager {
    protected get wantedShapes() {
        const arena = this.game.arena as SandboxArena;
        const mode = arena.getPracticeMode?.() ?? "none";
        if (mode === "2teams" || mode === "4teams") {
            return 1000; // same as the real team modes (default ShapeManager)
        }
        if (mode === "tag") {
            // Same formula as TagShapeManager in the real Tag mode.
            const size = (this.game.arena.width + this.game.arena.height) / 2;
            const ratio = Math.ceil(Math.pow(size / 2500, 2));
            return Math.floor(12.5 * ratio);
        }
        let i = 0;
        for (const client of this.game.clients) {
            if (client.camera) i += 1;
        }
        // Bots farm shapes too; keep the field stocked for them.
        i += arena.getBotCount?.() ?? 0;
        return Math.floor(i * 12.5);
    }

    public override tick() {
        // Prune excess shapes when leaving a practice mode (1000 shapes
        // on the big map) back to the small sandbox field, preferring
        // shapes that are now outside the arena bounds.
        const wanted = this.wantedShapes;
        if (this.shapes.length > wanted) {
            const halfW = this.arena.width / 2, halfH = this.arena.height / 2;
            for (let pass = 0; pass < 2 && this.shapes.length > wanted; ++pass) {
                for (let i = this.shapes.length - 1; i >= 0 && this.shapes.length > wanted; --i) {
                    const shape = this.shapes[i];
                    const pos = shape?.positionData?.values;
                    const outside = !!pos && (Math.abs(pos.x) > halfW || Math.abs(pos.y) > halfH);
                    if (pass === 0 && !outside) continue;
                    if (shape && shape.hash !== 0) shape.delete();
                    this.shapes.splice(i, 1);
                }
            }
        }
        super.tick();
    }
}

/**
 * Sandbox Gamemode Arena
 */
export default class SandboxArena extends ArenaEntity {
    static override GAMEMODE_ID: string = "sandbox";

    /** Limits shape count to floor(12.5 * player count) */
    protected shapes: ShapeManager = new SandboxShapeManager(this);

    /** AI bot players (max 19), adjustable from the in-game panel. */
    private bots: SandboxBots;

    /** Practice Tag arena size (shrinks like real Tag, reset on entry). */
    private practiceTagSize = PRACTICE_ARENA_SIZE;
    private lastPracticeMode: SandboxPracticeMode = "none";

    public setBotCount(count: number): number {
        return this.bots.setCount(count);
    }

    public getBotCount(): number {
        return this.bots ? this.bots.count : 0;
    }

    /** Practice mode (none / 2teams / 4teams / tag); no achievements. */
    public setPracticeMode(mode: SandboxPracticeMode): SandboxPracticeMode {
        this.game.enableAchievements = false;
        return this.bots.setPracticeMode(mode);
    }

    public getPracticeMode(): SandboxPracticeMode {
        return this.bots ? this.bots.getPracticeMode() : "none";
    }

    /** Panel display mode (restart target while AC is clearing). */
    public getDisplayPracticeMode(): SandboxPracticeMode {
        return this.bots ? this.bots.getDisplayPracticeMode() : "none";
    }

    /**
     * Leaderboard. Tag practice mirrors the original Tag mode
     * (TagArena.updateScoreboard): team entries instead of players —
     * team colour bar, team name (BLUE / RED), no tank icon (-1),
     * roster count as the score with a " player(s)" suffix, sorted
     * by count descending, and hiddenScores like the real mode.
     * Every other practice mode keeps the normal player leaderboard.
     * Runs every tick (scoreboardUpdateInterval = 1), so counts move
     * live as Tag conversions happen.
     */
    protected override updateScoreboard(scoreboardPlayers: TankBody[]) {
        const entries = this.bots?.getTagScoreboardEntries();
        if (!entries) {
            if (this.arenaData.values.flags & ArenaFlags.hiddenScores) {
                this.arenaData.flags &= ~ArenaFlags.hiddenScores;
            }
            // The player leaderboard never writes suffixes, so clear
            // Tag's " player(s)" leftovers when switching back.
            for (let i = 0; i < 10; ++i) {
                this.arenaData.values.scoreboardSuffixes[i as ValidScoreboardIndex] = "";
            }
            super.updateScoreboard(scoreboardPlayers);
            return;
        }
        this.arenaData.flags |= ArenaFlags.hiddenScores;
        if (this.arenaData.values.flags & ArenaFlags.showsLeaderArrow) {
            this.arenaData.flags &= ~ArenaFlags.showsLeaderArrow;
        }
        for (let i = 0; i < entries.length; ++i) {
            const entry = entries[i];
            const idx = i as ValidScoreboardIndex;
            this.arenaData.values.scoreboardColors[idx] = entry.color;
            this.arenaData.values.scoreboardNames[idx] = entry.name;
            this.arenaData.values.scoreboardTanks[idx] = -1 as any;
            this.arenaData.values.scoreboardScores[idx] = entry.count;
            this.arenaData.values.scoreboardSuffixes[idx] = entry.count === 1 ? " player" : " players";
        }
        this.arenaData.scoreboardAmount = entries.length;
    }

    /**
     * Apply a practice mode's map bounds immediately (used at the AC
     * clear restart so bases/spawns use the fresh size; Tag shrink
     * resets). The per-tick logic in tick() keeps it from there.
     */
    public applyPracticeBounds(mode: SandboxPracticeMode) {
        if (mode === "2teams" || mode === "4teams") {
            this.updateBounds(PRACTICE_ARENA_SIZE, PRACTICE_ARENA_SIZE);
        } else if (mode === "tag") {
            this.practiceTagSize = PRACTICE_ARENA_SIZE;
            this.updateBounds(this.practiceTagSize, this.practiceTagSize);
        } else {
            this.setSandboxArenaSize(this.game.clients.size + this.getBotCount());
        }
    }

    public override spawnPlayer(tank: TankBody, client: Client) {
        // Team first so factory spawn / colours see the practice team.
        this.bots.onPlayerSpawn(tank, client);
        super.spawnPlayer(tank, client);
        // Practice 2/4 Teams: spawn/respawn inside the own base.
        this.bots.placePlayerInBase(tank, client);
    }

    /** Bots count as alive players for the leaderboard / leader arrow. */
    public override getAlivePlayers(): TankBody[] {
        return [...super.getAlivePlayers(), ...this.bots.aliveTanks()];
    }

    public constructor(game: GameServer) {
        super(game);

        this.arenaData.values.flags |= ArenaFlags.canUseCheats;
        this.state = ArenaState.OPEN; // Sandbox should start instantly, no countdown
        this.game.enableAchievements = false;
        this.bots = new SandboxBots(game, this);

        this.setSandboxArenaSize(0);
    }
    
    public setSandboxArenaSize(playerCount: number) {
        const arenaSize = Math.floor(25 * Math.sqrt(Math.max(playerCount, 1))) * 100;
        this.updateBounds(arenaSize, arenaSize);
    }

    public tick(tick: number) {
        const mode = this.getPracticeMode();
        if (mode !== this.lastPracticeMode) {
            this.lastPracticeMode = mode;
            if (mode === "tag") this.practiceTagSize = PRACTICE_ARENA_SIZE;
        }
        if (mode === "2teams" || mode === "4teams") {
            // Same map size as the real team modes, not sandbox-scaled.
            this.updateBounds(PRACTICE_ARENA_SIZE, PRACTICE_ARENA_SIZE);
        } else if (mode === "tag") {
            // Same map size and shrink as the real Tag mode.
            if ((tick % TAG_SHRINK_INTERVAL) === 0 && this.practiceTagSize > TAG_MIN_SIZE) {
                this.practiceTagSize -= TAG_SHRINK_AMOUNT;
            }
            this.updateBounds(this.practiceTagSize, this.practiceTagSize);
        } else {
            // Arena grows with bots too, so 9 max-level bots are not
            // crammed into the single-player sandbox.
            this.setSandboxArenaSize(this.game.clients.size + this.getBotCount());
        }
        this.bots.tick(tick);

        super.tick(tick);
    }
}
