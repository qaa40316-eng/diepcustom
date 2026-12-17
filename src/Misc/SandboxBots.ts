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
    along with this program.  If not, see <https://www.gnu.org/licenses/>
*/

import type GameServer from "../Game";
import { AIState, Inputs } from "../Entity/AI";
import TankBody from "../Entity/Tank/TankBody";
import ArenaCloser from "../Entity/Misc/ArenaCloser";
import Bullet from "../Entity/Tank/Projectile/Bullet";
import { CameraEntity } from "../Native/Camera";
import { Entity } from "../Native/Entity";
import TankDefinitions from "../Const/TankDefinitions";
import { Color, EntityTags, InputFlags, Stat, StatCount, StyleFlags } from "../Const/Enums";
import { TeamEntity } from "../Entity/Misc/TeamEntity";
import TeamBase from "../Entity/Misc/TeamBase";
import type Client from "../Client";
import type LivingEntity from "../Entity/Live";
import { maxPlayerLevel } from "../config";

/**
 * Sandbox AI bot players (max 19, count adjustable from the in-game panel).
 *
 * A bot is a plain TankBody driven by its own Inputs, with a bare
 * CameraEntity holding its level/stats. It is deliberately NOT a Client:
 * it does not count as a connected player, so the sandbox godmode
 * single-client rule, arena sizing by client count and the global player
 * count are unaffected, and other gamemodes never see bots.
 *
 * Behaviour, modelled on diep.io's sandbox bots: spawn at max level with a
 * random endgame tank and a popular skill build, hunt players that are not
 * in godmode / Arena Closer form (bots fight each other too, humans are
 * preferred), farm shapes when nobody is around, and respawn immediately after death
 * with a new random tank.
 */

export const MAX_SANDBOX_BOTS = 19;

/** Sandbox practice modes: none = free-for-all sandbox bots. */
export type SandboxPracticeMode = "none" | "2teams" | "4teams" | "tag";
export const SANDBOX_PRACTICE_MODES: SandboxPracticeMode[] = ["none", "2teams", "4teams", "tag"];
/** Team colours by index: blue, red, green, purple. Tag uses the first two. */
const PRACTICE_TEAM_COLORS = [Color.TeamBlue, Color.TeamRed, Color.TeamGreen, Color.TeamPurple];
/** How far a bot notices players / bosses / shapes. */
const VIEW_RANGE = 1700;
/** Arena Closer clear sweep duration before the field restarts (3s). */
const CLEAR_TICKS = 75;
/** Arena Closers spawned for a clear sweep. */
const CLEAR_CLOSERS = 3;

/**
 * Popular builds, in this codebase's stat order:
 * [MovementSpeed, Reload, BulletDamage, BulletPenetration, BulletSpeed,
 *  BodyDamage, MaxHealth, HealthRegen]
 * (diep.io wiki order is the reverse; e.g. the classic bullet build
 *  0/0/0/7/7/7/7/5 wiki = 5/7/7/7/7/0/0/0 here, +5 points at level 60
 *  into health/regen.)
 * Every build sums to 38 = stat points at level 60
 * (ClientCamera.calculateStatCount(60)); values are clamped to each
 * tank's per-stat max and any shortfall is redistributed by priority.
 */
const BUILDS: Record<string, number[]> = {
    bullet:   [5, 7, 7, 7, 7, 0, 3, 2],
    sniper:   [4, 6, 7, 7, 7, 0, 5, 2],
    destroyer:[5, 7, 7, 7, 5, 0, 5, 2],
    drone:    [7, 7, 7, 7, 3, 0, 5, 2],
    necro:    [7, 7, 7, 7, 3, 0, 5, 2],
    trapper:  [5, 7, 7, 7, 5, 0, 5, 2],
    minion:   [5, 7, 7, 7, 5, 0, 5, 2],
    booster:  [7, 5, 7, 7, 5, 2, 3, 2],
    rammer:   [10, 0, 0, 0, 0, 10, 10, 8],
    blender:  [10, 0, 0, 0, 0, 12, 10, 6],
    autosmasher: [8, 4, 4, 4, 2, 8, 6, 2],
};
/** Redistribution priority when a tank's stat caps clamp a build. */
const STAT_PRIORITY: Stat[] = [
    Stat.Reload, Stat.BulletDamage, Stat.BulletPenetration, Stat.BulletSpeed,
    Stat.MovementSpeed, Stat.MaxHealth, Stat.HealthRegen, Stat.BodyDamage
];

/** Tank name -> build archetype + preferred fighting distance. */
const ARCHETYPES: Record<string, { build: string, range: number }> = {};
function archetype(build: string, range: number, names: string[]) {
    for (const name of names) ARCHETYPES[name] = { build, range };
}
archetype("sniper", 950, ["Ranger", "Predator", "Assassin", "Stalker", "Hitman", "Ambusher", "Apex Predator"]);
archetype("destroyer", 750, ["Annihilator", "Hybrid", "Glider", "Firework", "Skimmer", "Rocketeer", "Cyclone"]);
archetype("drone", 720, ["Overlord", "Manager", "Battalion", "Boss"]);
archetype("necro", 720, ["Necromancer", "Resurrector"]);
archetype("trapper", 650, ["Mega Trapper", "Tri-Trapper", "Overtrapper", "Gunner Trapper", "Auto Trapper", "Overovertrapper", "Defender's Son", "Mega Gunner Trapper"]);
archetype("minion", 700, ["Factory", "Automator"]);
archetype("booster", 0, ["Booster", "Striker", "Tri-Angle", "Fighter", "Triple Flank"]);
archetype("rammer", 0, ["Smasher", "Landmine", "Spike", "Mega Smasher"]);
archetype("blender", 0, ["Blender"]);
archetype("autosmasher", 0, ["Auto Smasher"]);
const DEFAULT_ARCHETYPE = { build: "bullet", range: 620 };

/**
 * Random tank pool: every playable endgame tank (level requirement 45 or
 * 60, which includes the 10th-anniversary 60s). Excludes devOnly
 * placeholders, Decade (boss), Arena Closer / Mothership / Dominators
 * (level requirement 0).
 */
const BOT_TANK_POOL: number[] = TankDefinitions
    .map((def, id) => ({ def, id }))
    .filter(({ def }) => !!def && !def.flags.devOnly && def.levelRequirement >= 45 && def.name !== "Decade")
    .map(({ id }) => id);

interface BotSlot {
    name: string;
    camera: CameraEntity | null;
    tank: TankBody | null;
    inputs: Inputs;
    target: TankBody | null;
    /** Shape/boss being farmed when no player target. */
    farmTarget: any | null;
    strafeDir: number;
    strafeUntilTick: number;
    wanderX: number;
    wanderY: number;
    wanderUntilTick: number;
    aimWobblePhase: number;
    scanOffset: number;
    /** Practice team index, or null in free-for-all. Kept across respawns;
     *  Tag rewrites it to the killer's team on death. */
    teamIndex: number | null;
    /** Retreating to the practice base to heal (2/4 Teams only). */
    retreating: boolean;
    /** Cached bullet-dodge vector (recomputed every other tick). */
    evadeX: number;
    evadeY: number;
    /** Stealth camping: spot + relocate deadline (invisibility tanks). */
    campX: number;
    campY: number;
    campUntilTick: number;
}

export default class SandboxBots {
    private game: GameServer;
    private arena: any;
    private bots: BotSlot[] = [];
    /** Per-tick shared snapshots so 19 bots don't each rescan every
     * entity (bullet dodge / target scan / farm scan). */
    private tickPlayers: TankBody[] = [];
    private tickBullets: any[] = [];
    private tickFarm: any[] = [];
    /**
     * Count requested from the panel, applied on the next arena tick:
     * spawning needs findSpawnLocation -> HashGrid.getFirstMatch, which
     * throws outside a tick, and panel messages arrive on the
     * render-state socket between ticks.
     */
    private pendingCount: number | null = null;
    private practiceMode: SandboxPracticeMode = "none";
    /** Pre-created practice teams (blue/red/green/purple). Sharing a
     *  TeamEntity is what turns friendly fire off (Live.handleCollision)
     *  and gives team colours via TeamEntity.setTeam. */
    private practiceTeams: TeamEntity[];
    /** Human player -> practice team index (Tag conversion rewrites it). */
    private playerTeamMap: WeakMap<Client, number> = new WeakMap();
    /** Team bases for practice 2/4 Teams (Tag / none have none). */
    private practiceBases: TeamBase[] = [];
    private basesMode: SandboxPracticeMode | null = null;
    /**
     * Practice mode switch queued from the panel (arrives between
     * ticks on the render-state socket). Applied directly on the next
     * arena tick — teams/bases/map size swap immediately, no Arena
     * Closer clear/restart for a plain mode switch.
     */
    private pendingSwitch: SandboxPracticeMode | null = null;
    /**
     * Arena Closer clear/restart state, Tag practice only: a decided
     * Tag round queues a clear — yellow Arena Closers sweep in and
     * shoot the field up for CLEAR_TICKS (humans included), then
     * tanks/bullets/shapes/bases are wiped and a fresh Tag round
     * starts (teams rebalanced, everyone respawned, Tag shrink
     * reset). `nextMode` is normally "tag"; a panel switch during
     * the sweep retargets the restart to that mode instead of
     * interrupting the clear.
     */
    private pendingClear: { nextMode: SandboxPracticeMode } | null = null;
    private clearing: { untilTick: number, nextMode: SandboxPracticeMode } | null = null;
    private closers: ArenaCloser[] = [];
    /**
     * Humans present for a Tag sweep, with their pre-sweep state.
     * The sweep clears them too — godmode and Arena Closer form
     * included — and they respawn fresh in the new round with
     * tank/level/stats and their godmode setting restored from
     * this snapshot.
     */
    private clearHumans: {
        client: Client,
        tank: TankBody,
        wasInvulnerable: boolean,
        wasACForm: boolean,
        name: string,
        tankId: TankBody["currentTank"],
        level: number,
        score: number,
        scoreReward: number,
        arenaCloserScore: number,
        statsAvailable: number,
        statLevels: number[],
        levelbarProgress: number,
        levelbarMax: number,
    }[] = [];
    /** Tag round has had both teams populated; emptying one decides it. */
    private tagRoundLive = false;

    public constructor(game: GameServer, arena: any) {
        this.game = game;
        this.arena = arena;
        this.practiceTeams = PRACTICE_TEAM_COLORS.map(color => new TeamEntity(game, color));
    }

    public getPracticeMode(): SandboxPracticeMode {
        return this.practiceMode;
    }

    /** Mode shown on the panel: queued switch / Tag restart target. */
    public getDisplayPracticeMode(): SandboxPracticeMode {
        return this.pendingSwitch ?? this.clearing?.nextMode
            ?? this.pendingClear?.nextMode ?? this.practiceMode;
    }

    /**
     * Tag practice leaderboard entries in the original Tag mode's
     * format (see TagArena.updateScoreboard): one entry per team
     * with the team name (BLUE / RED), team colour and roster count,
     * sorted by count descending. Null outside Tag practice. Like
     * the original (updateTeamScores -> getTeamPlayers), the count
     * is alive tanks on the team: humans + bots via the sandbox
     * getAlivePlayers override, so conversions and respawns move
     * it live. During a Tag AC sweep the team leaderboard stays up
     * until the fresh round starts.
     */
    public getTagScoreboardEntries(): { name: string, color: Color, count: number }[] | null {
        if (this.practiceMode !== "tag") return null;
        return [0, 1]
            .map(i => ({
                name: this.practiceTeams[i].teamName,
                color: this.practiceTeams[i].teamData.values.teamColor,
                count: this.arena.getTeamPlayers(this.practiceTeams[i]).length,
            }))
            .sort((a, b) => b.count - a.count);
    }

    private get teamCount(): number {
        return this.practiceMode === "4teams" ? 4 : this.practiceMode === "none" ? 0 : 2;
    }

    private get hasBases(): boolean {
        return this.practiceMode === "2teams" || this.practiceMode === "4teams";
    }

    /**
     * Base rectangle for a practice team, mirroring the real modes:
     * 2 Teams = full-height strips on the left (blue) / right (red)
     * edges; 4 Teams = corner squares (blue NW, red SE, green SW,
     * purple NE, same corners as Team4). Sized from the current
     * sandbox arena, which grows with participant count.
     */
    private baseGeometry(idx: number): { cx: number, cy: number, xExtent: number, yExtent: number } | null {
        if (!this.hasBases || idx < 0 || idx >= this.teamCount) return null;
        const W = this.arena.width, H = this.arena.height;
        if (this.practiceMode === "2teams") {
            const strip = Math.max(450, W * 0.09);
            return {
                cx: idx === 0 ? -W / 2 + strip / 2 : W / 2 - strip / 2,
                cy: 0, xExtent: strip, yExtent: H,
            };
        }
        const size = Math.max(700, Math.min(W, H) * 0.15);
        const corners = [[-1, -1], [1, 1], [-1, 1], [1, -1]]; // blue, red, green, purple
        const [sx, sy] = corners[idx];
        return {
            cx: sx * (W / 2 - size / 2),
            cy: sy * (H / 2 - size / 2),
            xExtent: size, yExtent: size,
        };
    }

    private insideBase(idx: number, x: number, y: number): boolean {
        const geo = this.baseGeometry(idx);
        if (!geo) return false;
        return Math.abs(x - geo.cx) <= geo.xExtent / 2
            && Math.abs(y - geo.cy) <= geo.yExtent / 2;
    }

    private randomBasePosition(idx: number): { x: number, y: number } | null {
        const geo = this.baseGeometry(idx);
        if (!geo) return null;
        const insetX = Math.min(140, geo.xExtent / 4);
        const insetY = Math.min(140, geo.yExtent / 4);
        return {
            x: geo.cx + (Math.random() - 0.5) * Math.max(0, geo.xExtent - insetX * 2),
            y: geo.cy + (Math.random() - 0.5) * Math.max(0, geo.yExtent - insetY * 2),
        };
    }

    /**
     * Create / remove / re-layout practice bases. Runs on the arena
     * tick (mode switches arrive between ticks on the render-state
     * socket), so bases appear/disappear within a tick of switching;
     * Tag and "none" have no bases. Defender drones come from
     * TeamBase itself, same counts as the real modes (2 Teams:
     * 12 spawners x 2 drones per strip; 4 Teams: 12 per corner).
     */
    private ensureBases() {
        if (this.basesMode !== this.practiceMode) {
            for (const base of this.practiceBases) {
                if (Entity.exists(base)) base.destroy(false);
            }
            this.practiceBases = [];
            this.basesMode = this.practiceMode;
            if (this.hasBases) {
                for (let i = 0; i < this.teamCount; ++i) {
                    const spawners = this.practiceMode === "2teams" ? 12 : 1;
                    const drones = this.practiceMode === "2teams" ? 2 : 12;
                    this.practiceBases.push(new TeamBase(
                        this.game, this.practiceTeams[i], 0, 0, 100, 100, true, spawners, drones));
                }
            }
        }
        // Follow the dynamic sandbox arena size.
        for (let i = 0; i < this.practiceBases.length; ++i) {
            const geo = this.baseGeometry(i);
            if (geo) this.practiceBases[i].setLayout(geo.cx, geo.cy, geo.yExtent, geo.xExtent);
        }
    }

    /** Heal friendly tanks standing in their own base. */
    private healInBases() {
        if (!this.hasBases) return;
        const heal = (tank: any, idx: number | null) => {
            if (!tank || idx === null || !Entity.exists(tank) || !TankBody.isTank(tank)
                || tank.deletionAnimation || tank.arenaCloserForm) return;
            const { health, maxHealth } = tank.healthData.values;
            if (health <= 0 || health >= maxHealth) return;
            const pos = tank.positionData.values;
            if (this.insideBase(idx, pos.x, pos.y)) {
                tank.healthData.health = Math.min(maxHealth, health + maxHealth / 250);
            }
        };
        for (const client of this.game.clients) {
            heal(client.camera?.cameraData.values.player,
                this.playerTeamMap.get(client) ?? null);
        }
        for (const bot of this.bots) heal(bot.tank, bot.teamIndex);
    }

    /** Spawn/respawn placement for humans in practice 2/4 Teams. */
    public placePlayerInBase(tank: TankBody, client: Client) {
        if (!this.hasBases) return;
        const idx = this.playerTeamMap.get(client);
        if (idx === undefined) return;
        const pos = this.randomBasePosition(idx);
        if (pos) {
            tank.positionData.values.x = pos.x;
            tank.positionData.values.y = pos.y;
        }
    }

    /**
     * Switch practice mode directly: queued here (panel messages
     * arrive between ticks) and applied on the next arena tick by
     * applyPendingSwitch — no Arena Closer clear/restart. Only a
     * decided Tag round still gets the AC sweep. Switching during
     * that sweep retargets the restart to the chosen mode.
     * Re-selecting the current (or already queued) mode is a no-op.
     * Achievements stay off: Sandbox disables them for the whole
     * game server, practice included.
     */
    public setPracticeMode(mode: SandboxPracticeMode): SandboxPracticeMode {
        if (!SANDBOX_PRACTICE_MODES.includes(mode)) return this.getDisplayPracticeMode();
        this.game.enableAchievements = false;
        if (mode === this.getDisplayPracticeMode()) return mode;
        if (this.clearing) {
            this.clearing.nextMode = mode;
        } else if (this.pendingClear) {
            this.pendingClear.nextMode = mode;
        } else {
            this.pendingSwitch = mode;
        }
        return mode;
    }

    /**
     * Apply a queued practice mode switch right away: map bounds,
     * teams (rebalanced round-robin) and bases swap this tick.
     * Everyone keeps their tank/level/health/godmode/AC form; alive
     * participants are teleported into their own base in 2/4 Teams,
     * or back inside the (possibly much smaller) arena otherwise,
     * so nobody is left standing in an enemy base or outside the
     * new bounds. Bullets/shapes/bosses are left alone.
     */
    private applyPendingSwitch() {
        if (this.pendingSwitch === null) return;
        const mode = this.pendingSwitch;
        this.pendingSwitch = null;
        this.practiceMode = mode;
        this.game.enableAchievements = false;
        this.tagRoundLive = false;
        this.rebalanceTeams();
        // Bounds for the new mode right away (incl. Tag shrink reset)
        // so bases and teleport placement use the fresh map size.
        this.arena.applyPracticeBounds?.(mode);
        this.ensureBases();
        this.enforceTeams();

        const place = (tank: TankBody, idx: number | null) => {
            if (!Entity.exists(tank) || tank.deletionAnimation
                || tank.healthData.values.health <= 0) return;
            const basePos = idx !== null ? this.randomBasePosition(idx) : null;
            const pos = tank.positionData.values;
            const inside = Math.abs(pos.x) < this.arena.width / 2 - 200
                && Math.abs(pos.y) < this.arena.height / 2 - 200;
            const dest = basePos ?? (inside ? null
                : this.arena.findSpawnLocation(this.arena.width * 0.85, this.arena.height * 0.85));
            if (dest) {
                pos.x = dest.x;
                pos.y = dest.y;
                tank.velocity.set({ x: 0, y: 0 });
            }
        };
        for (const client of this.game.clients) {
            const tank = client.camera?.cameraData.values.player;
            if (Entity.exists(tank) && TankBody.isTank(tank)) {
                place(tank, mode === "none" ? null : this.playerTeamMap.get(client) ?? null);
            }
        }
        for (const bot of this.bots) {
            bot.target = null;
            bot.farmTarget = null;
            bot.retreating = false;
            if (bot.tank) place(bot.tank, mode === "none" ? null : bot.teamIndex);
        }
    }

    /** Rebalance humans + bots round-robin onto the current mode's teams. */
    private rebalanceTeams() {
        this.playerTeamMap = new WeakMap();
        for (const bot of this.bots) { bot.teamIndex = null; bot.target = null; bot.retreating = false; }
        if (this.practiceMode !== "none") {
            let next = 0;
            for (const client of this.game.clients) {
                this.playerTeamMap.set(client, next++ % this.teamCount);
            }
            for (const bot of this.bots) bot.teamIndex = next++ % this.teamCount;
        }
    }

    /** Team sizes across humans (assigned) + bot slots. */
    private teamSizes(): number[] {
        const sizes = new Array(this.teamCount).fill(0);
        if (!this.teamCount) return sizes;
        for (const client of this.game.clients) {
            const idx = this.playerTeamMap.get(client);
            if (idx !== undefined && idx < this.teamCount) sizes[idx]++;
        }
        for (const bot of this.bots) {
            if (bot.teamIndex !== null && bot.teamIndex < this.teamCount) sizes[bot.teamIndex]++;
        }
        return sizes;
    }

    private smallestTeamIndex(): number {
        const sizes = this.teamSizes();
        let best = 0;
        for (let i = 1; i < sizes.length; ++i) if (sizes[i] < sizes[best]) best = i;
        return best;
    }

    private teamIndexOf(entity: any): number | null {
        const team = entity?.relationsData?.values?.team;
        const idx = this.practiceTeams.indexOf(team);
        return idx >= 0 && idx < this.teamCount ? idx : null;
    }

    /** Apply (or clear, when idx is null) a practice team on a tank. */
    private applyTeam(tank: TankBody, idx: number | null) {
        if (idx !== null && this.teamCount) {
            const team = this.practiceTeams[idx];
            if (tank.relationsData.values.team !== team
                || (!tank.arenaCloserForm
                    && tank.styleData.values.color !== team.teamData.values.teamColor)) {
                TeamEntity.setTeam(team, tank);
                // Arena Closer form is always yellow; its tick reasserts
                // that, and enforceTeams restores the team colour after.
                if (tank.arenaCloserForm) tank.styleData.color = Color.Neutral;
            }
        } else if (this.practiceTeams.includes(tank.relationsData.values.team as TeamEntity)) {
            tank.relationsData.values.team = tank.cameraEntity;
            tank.cameraEntity.relationsData.values.team = tank.cameraEntity;
            if (!tank.arenaCloserForm) tank.styleData.color = Color.Tank;
        }
    }

    /**
     * Arena.spawnPlayer hook: assign a joining/respawning human to the
     * smallest team (respawns keep their team, incl. Tag conversion)
     * and record Tag conversion on death.
     */
    public onPlayerSpawn(tank: TankBody, client: Client) {
        if (this.practiceMode !== "none" && this.playerTeamMap.get(client) === undefined) {
            this.playerTeamMap.set(client, this.smallestTeamIndex());
        }
        const idx = this.practiceMode === "none" ? null : this.playerTeamMap.get(client) ?? null;
        this.applyTeam(tank, idx);

        const deathMixin = tank.onDeath.bind(tank);
        tank.onDeath = (killer: LivingEntity) => {
            if (this.practiceMode === "tag") {
                const killerIdx = this.teamIndexOf(killer);
                const victimIdx = this.playerTeamMap.get(client);
                if (killerIdx !== null && killerIdx !== victimIdx) {
                    this.playerTeamMap.set(client, killerIdx);
                }
            }
            deathMixin(killer);
        };
    }

    /** Keep every alive participant on its assigned team/colour. */
    private enforceTeams() {
        for (const client of this.game.clients) {
            const tank = client.camera?.cameraData.values.player;
            if (!Entity.exists(tank) || !TankBody.isTank(tank)) continue;
            if (this.practiceMode !== "none" && this.playerTeamMap.get(client) === undefined) {
                this.playerTeamMap.set(client, this.smallestTeamIndex());
            }
            this.applyTeam(tank, this.practiceMode === "none"
                ? null : this.playerTeamMap.get(client) ?? null);
        }
        for (const bot of this.bots) {
            if (bot.tank && Entity.exists(bot.tank) && !bot.tank.deletionAnimation) {
                this.applyTeam(bot.tank, this.practiceMode === "none" ? null : bot.teamIndex);
            }
        }
    }


    public get count(): number {
        return this.pendingCount ?? this.bots.length;
    }

    /** Alive bot tanks, for the leaderboard / getAlivePlayers. */
    public aliveTanks(): TankBody[] {
        const tanks: TankBody[] = [];
        for (const bot of this.bots) {
            if (bot.tank && Entity.exists(bot.tank) && !bot.tank.deletionAnimation
                && bot.tank.healthData.values.health > 0) tanks.push(bot.tank);
        }
        return tanks;
    }

    /** Queue a bot count (clamped 0..MAX_SANDBOX_BOTS), applied next tick. */
    public setCount(count: number): number {
        this.pendingCount = Math.max(0, Math.min(MAX_SANDBOX_BOTS, Math.floor(count) || 0));
        return this.pendingCount;
    }

    private applyPendingCount() {
        if (this.pendingCount === null) return;
        const wanted = this.pendingCount;
        this.pendingCount = null;
        while (this.bots.length < wanted) {
            const slot: BotSlot = {
                name: `BOT ${this.bots.length + 1}`,
                camera: null,
                tank: null,
                inputs: new Inputs(),
                target: null,
                farmTarget: null,
                strafeDir: Math.random() < 0.5 ? -1 : 1,
                strafeUntilTick: 0,
                wanderX: 0,
                wanderY: 0,
                wanderUntilTick: 0,
                aimWobblePhase: Math.random() * Math.PI * 2,
                scanOffset: this.bots.length % 5,
                teamIndex: null,
                retreating: false,
                evadeX: 0,
                evadeY: 0,
                campX: 0,
                campY: 0,
                campUntilTick: 0,
            };
            if (this.practiceMode !== "none") slot.teamIndex = this.smallestTeamIndex();
            this.bots.push(slot);
            this.spawn(slot);
        }
        while (this.bots.length > wanted) {
            const slot = this.bots.pop() as BotSlot;
            this.despawn(slot);
        }
    }

    private despawn(slot: BotSlot) {
        slot.inputs.flags = 0;
        slot.inputs.movement.set({ x: 0, y: 0 });
        if (slot.tank && Entity.exists(slot.tank)) slot.tank.destroy(false);
        if (slot.camera && Entity.exists(slot.camera)) slot.camera.delete();
        slot.tank = null;
        slot.camera = null;
        slot.target = null;
        slot.farmTarget = null;
    }

    private spawn(slot: BotSlot) {
        const camera = new CameraEntity(this.game);
        camera.relationsData.values.team = camera;
        const tank = new TankBody(this.game, camera, slot.inputs);
        camera.cameraData.player = tank;
        camera.relationsData.owner = tank;
        camera.relationsData.parent = tank;

        const tankId = BOT_TANK_POOL[Math.floor(Math.random() * BOT_TANK_POOL.length)];
        tank.setTank(tankId);
        camera.setLevel(maxPlayerLevel);
        this.applyBuild(camera, tank);
        tank.nameData.name = slot.name;
        tank.healthData.health = tank.healthData.values.maxHealth;
        if (this.practiceMode !== "none" && slot.teamIndex === null) {
            slot.teamIndex = this.smallestTeamIndex();
        }
        this.applyTeam(tank, this.practiceMode === "none" ? null : slot.teamIndex);
        // Tag: dying to an enemy converts this bot to the killer's team;
        // the immediate respawn then spawns on the new team.
        const deathMixin = tank.onDeath.bind(tank);
        tank.onDeath = (killer: LivingEntity) => {
            if (this.practiceMode === "tag") {
                const killerIdx = this.teamIndexOf(killer);
                if (killerIdx !== null && killerIdx !== slot.teamIndex) {
                    slot.teamIndex = killerIdx;
                }
            }
            deathMixin(killer);
        };

        // Practice 2/4 Teams: spawn/respawn inside the own base.
        const basePos = slot.teamIndex !== null ? this.randomBasePosition(slot.teamIndex) : null;
        const pos = basePos ?? this.arena.findSpawnLocation(this.arena.width * 0.85, this.arena.height * 0.85);
        tank.positionData.values.x = pos.x;
        tank.positionData.values.y = pos.y;
        slot.retreating = false;
        slot.inputs.mouse.set({ x: pos.x + 100, y: pos.y });
        slot.inputs.flags = 0;
        slot.inputs.movement.set({ x: 0, y: 0 });

        slot.camera = camera;
        slot.tank = tank;
        slot.target = null;
        slot.farmTarget = null;
        slot.wanderUntilTick = 0;
    }

    private applyBuild(camera: CameraEntity, tank: TankBody) {
        const archetype = ARCHETYPES[tank.definition.name] ?? DEFAULT_ARCHETYPE;
        const build = [...(BUILDS[archetype.build] ?? BUILDS.bullet)];
        const limits = tank.definition.stats.map(s => s.max);
        let total = 0;
        for (let i = 0; i < StatCount; ++i) {
            build[i] = Math.min(build[i] ?? 0, limits[i] ?? 0);
            total += build[i];
        }
        // Level 60 grants 38 points; top up whatever the caps clamped away.
        let remaining = 38 - total;
        for (const stat of STAT_PRIORITY) {
            if (remaining <= 0) break;
            const add = Math.min(remaining, (limits[stat] ?? 0) - build[stat]);
            if (add > 0) { build[stat] += add; remaining -= add; }
        }
        for (let i: Stat = 0; i < StatCount; ++i) {
            camera.cameraData.statLevels[i] = build[i];
        }
        camera.cameraData.statsAvailable = 0;
        tank.calculateStatData();
    }

    public tick(tick: number) {
        this.applyPendingSwitch();
        if (this.pendingClear && !this.clearing) {
            const pending = this.pendingClear;
            this.pendingClear = null;
            this.startClear(tick, pending.nextMode);
        }
        if (this.clearing) {
            this.tickClearing(tick);
            if (tick >= this.clearing.untilTick) this.finishClear();
            return;
        }
        this.ensureBases();
        this.applyPendingCount();
        this.enforceTeams();
        this.healInBases();
        if (this.bots.length) {
            this.tickPlayers = this.arena.getAlivePlayers() as TankBody[];
            this.tickBullets = [];
            this.tickFarm = [];
            const entities = this.game.entities.inner;
            for (let i = 0; i <= this.game.entities.lastId; ++i) {
                const e: any = entities[i];
                if (!e || e.hash === 0) continue;
                if (e instanceof Bullet) this.tickBullets.push(e);
                else if (e.positionData && e.healthData
                    && (e.entityTags & (EntityTags.isBoss | EntityTags.isShape))
                    && !e.deletionAnimation && e.healthData.values.health > 0) {
                    this.tickFarm.push(e);
                }
            }
        }
        for (const bot of this.bots) this.tickBot(bot, tick);
        this.checkTagRound();
    }

    /**
     * Tag: once both teams have been populated, everyone ending up on
     * one team (conversions) decides the round -> Arena Closers clear
     * the field and a fresh Tag round starts. A lone participant never
     * triggers it (both teams were never populated).
     */
    private checkTagRound() {
        if (this.practiceMode !== "tag") { this.tagRoundLive = false; return; }
        const sizes = this.teamSizes();
        if (sizes[0] > 0 && sizes[1] > 0) {
            this.tagRoundLive = true;
        } else if (this.tagRoundLive && sizes[0] + sizes[1] >= 2) {
            this.tagRoundLive = false;
            this.pendingClear = { nextMode: "tag" };
        }
    }

    /**
     * Snapshot a human for the Tag sweep (once per client; later
     * calls only retarget the record at a respawned tank). The
     * player is cleared like everyone else: Arena Closer form is
     * exited first (restoring the real tank/level and the pre-form
     * godmode setting, which is what gets snapshotted), then
     * invulnerability — godmode included — and spawn protection are
     * stripped so the closers can actually kill them. The godmode
     * setting is restored on the fresh respawn in finishClear.
     */
    private recordClearHuman(client: Client, tank: TankBody) {
        const existing = this.clearHumans.find(p => p.client === client);
        if (existing) {
            existing.tank = tank;
            this.stripHumanProtection(tank);
            return existing;
        }
        const wasACForm = tank.arenaCloserForm;
        if (tank.arenaCloserForm) tank.toggleArenaCloserForm();
        const camera = client.camera;
        const record = {
            client,
            tank,
            wasInvulnerable: tank.isInvulnerable,
            wasACForm,
            name: tank.nameData.values.name,
            tankId: tank.currentTank,
            level: camera?.cameraData.values.level ?? 1,
            score: camera?.cameraData.values.score ?? 0,
            scoreReward: tank.scoreReward,
            arenaCloserScore: tank.arenaCloserScore,
            statsAvailable: camera?.cameraData.values.statsAvailable ?? 0,
            statLevels: Array.from(camera?.cameraData.values.statLevels.values ?? []),
            levelbarProgress: camera?.cameraData.values.levelbarProgress ?? 0,
            levelbarMax: camera?.cameraData.values.levelbarMax ?? 0,
        };
        this.clearHumans.push(record);
        this.stripHumanProtection(tank);
        return record;
    }

    /** Make a human killable by the sweep, whatever they toggle. */
    private stripHumanProtection(tank: TankBody) {
        if (tank.arenaCloserForm) tank.toggleArenaCloserForm();
        tank.setInvulnerability(false);
        // Spawn protection (flashing) also zeroes damage taken.
        if (tank.styleData.values.flags & StyleFlags.isFlashing) {
            tank.styleData.flags &= ~StyleFlags.isFlashing;
        }
        tank.damageReduction = 1.0;
    }

    /** Begin the Tag Arena Closer sweep (announcement + closers). */
    private startClear(tick: number, nextMode: SandboxPracticeMode) {
        this.clearing = { untilTick: tick + CLEAR_TICKS, nextMode };
        this.game.broadcastMessage(
            "Tag 分出勝負！Arena Closer 進場清場，重新開局",
            0xFFE869, 4000, "sandbox_ac_clear");

        // Humans are cleared too, godmode and AC form included (see
        // recordClearHuman). Bots are fair game and do not respawn
        // until the fresh round.
        this.clearHumans = [];
        for (const client of this.game.clients) {
            const tank = client.camera?.cameraData.values.player;
            if (!Entity.exists(tank) || !TankBody.isTank(tank) || tank.deletionAnimation) continue;
            this.recordClearHuman(client, tank);
        }
        for (const bot of this.bots) {
            bot.inputs.flags = 0;
            bot.inputs.movement.set({ x: 0, y: 0 });
            bot.target = null;
            bot.farmTarget = null;
        }

        // Spawn the closers around the participants so the sweep is
        // visible where the action is, not across a 22300 map.
        const centroid = this.participantCentroid();
        const baseAngle = Math.random() * Math.PI * 2;
        this.closers = [];
        for (let i = 0; i < CLEAR_CLOSERS; ++i) {
            const ac = new ArenaCloser(this.game);
            const angle = baseAngle + (i / CLEAR_CLOSERS) * Math.PI * 2;
            ac.positionData.values.x = this.clampToArena(centroid.x + Math.cos(angle) * 1000, this.arena.width);
            ac.positionData.values.y = this.clampToArena(centroid.y + Math.sin(angle) * 1000, this.arena.height);
            ac.positionData.values.angle = angle + Math.PI;
            // Driven manually in tickClearing; possessed stops the
            // built-in AI from overriding the sweep inputs.
            ac.ai.state = AIState.possessed;
            this.closers.push(ac);
        }
    }

    private clampToArena(value: number, extent: number): number {
        const bound = Math.max(0, extent / 2 - 300);
        return Math.max(-bound, Math.min(bound, value));
    }

    private participantCentroid(): { x: number, y: number } {
        let x = 0, y = 0, n = 0;
        const add = (tank: any) => {
            if (Entity.exists(tank) && TankBody.isTank(tank) && !tank.deletionAnimation) {
                x += tank.positionData.values.x;
                y += tank.positionData.values.y;
                ++n;
            }
        };
        for (const client of this.game.clients) add(client.camera?.cameraData.values.player);
        for (const bot of this.bots) add(bot.tank);
        return n ? { x: x / n, y: y / n } : { x: 0, y: 0 };
    }

    /**
     * Tag sweep: closers hunt bots and humans on equal footing,
     * bots stay put, and humans are kept killable every tick so
     * toggling godmode / AC form or respawning mid-sweep does not
     * dodge the clear.
     */
    private tickClearing(tick: number) {
        for (const bot of this.bots) {
            bot.inputs.flags = 0;
            bot.inputs.movement.set({ x: 0, y: 0 });
        }
        for (const client of this.game.clients) {
            const tank = client.camera?.cameraData.values.player;
            if (!Entity.exists(tank) || !TankBody.isTank(tank) || tank.deletionAnimation) continue;
            this.recordClearHuman(client, tank);
        }
        this.enforceTeams();

        const centroid = this.participantCentroid();
        for (let i = 0; i < this.closers.length; ++i) {
            const ac = this.closers[i];
            if (!Entity.exists(ac)) continue;
            const pos = ac.positionData.values;
            // Nearest alive bot, else nearest human, else orbit centroid.
            let target: { x: number, y: number } | null = null;
            let bestDist = Infinity;
            const consider = (tank: any) => {
                if (!Entity.exists(tank) || !TankBody.isTank(tank) || tank.deletionAnimation
                    || tank.healthData.values.health <= 0) return;
                const dx = tank.positionData.values.x - pos.x;
                const dy = tank.positionData.values.y - pos.y;
                const dist = Math.hypot(dx, dy);
                if (dist < bestDist) { bestDist = dist; target = tank.positionData.values; }
            };
            for (const bot of this.bots) consider(bot.tank);
            // Nearest participant wins, humans included.
            for (const client of this.game.clients) {
                consider(client.camera?.cameraData.values.player);
            }
            if (!target) {
                const angle = tick / 25 + (i / Math.max(1, this.closers.length)) * Math.PI * 2;
                target = { x: centroid.x + Math.cos(angle) * 500, y: centroid.y + Math.sin(angle) * 500 };
                bestDist = Math.hypot(target.x - pos.x, target.y - pos.y);
            }
            const dx = target.x - pos.x, dy = target.y - pos.y;
            const dist = Math.hypot(dx, dy) || 1;
            if (dist > 420) {
                ac.inputs.movement.set({ x: dx / dist, y: dy / dist });
            } else {
                // Strafe around the target while firing.
                ac.inputs.movement.set({ x: -dy / dist * 0.6, y: dx / dist * 0.6 });
            }
            ac.inputs.mouse.set({ x: target.x, y: target.y });
            ac.inputs.flags = InputFlags.leftclick;
        }
    }

    /**
     * Fresh respawn for a human cleared by a Tag sweep: a brand new
     * tank in the new round (spawn placement / team via the normal
     * spawnPlayer path), with the pre-sweep tank/level/stats/score
     * and godmode setting restored from the snapshot instead of the
     * usual death penalty (respawn level + Basic tank).
     */
    private respawnClearedHuman(record: (typeof this.clearHumans)[number]) {
        const client = record.client;
        if (!this.game.clients.has(client) || !Entity.exists(client.camera)) return;
        client.createAndSpawnPlayer(record.name);
        const camera = client.camera;
        const tank = camera?.cameraData.values.player;
        if (!camera || !TankBody.isTank(tank)) return;

        camera.cameraData.level = record.level;
        camera.cameraData.levelbarProgress = record.levelbarProgress;
        camera.cameraData.levelbarMax = record.levelbarMax;
        for (let i: Stat = 0; i < StatCount; ++i) {
            camera.cameraData.statLevels[i] = record.statLevels[i] ?? 0;
        }
        tank.setTank(record.tankId);
        camera.cameraData.statsAvailable = record.statsAvailable;
        camera.cameraData.score = record.score;
        tank.scoreData.score = record.score;
        tank.scoreReward = record.scoreReward;
        tank.arenaCloserScore = record.arenaCloserScore;
        const targetSize = tank.baseSize * Math.pow(1.01, record.level - 1);
        if (tank.physicsData.values.size > 0) {
            tank.scale(targetSize / tank.physicsData.values.size);
        }
        camera.setFieldFactor(tank.definition.fieldFactor);
        tank.calculateStatData();
        tank.velocity.set({ x: 0, y: 0 });
        tank.healthData.health = tank.healthData.values.maxHealth;
        this.applyTeam(tank, this.practiceMode === "none"
            ? null : this.playerTeamMap.get(client) ?? null);
        // Godmode setting survives the clear, even though it did not
        // protect them from it.
        tank.setInvulnerability(record.wasInvulnerable);
        camera.spectatee = null;
        camera.cameraData.killedBy = "";
    }

    /**
     * End of Tag sweep: wipe bullets/shapes/bosses/bases and bot
     * tanks, rebalance, respawn everyone fresh in the restart mode
     * ("tag", or whatever a mid-sweep panel switch retargeted to).
     * Humans were cleared with the field (anyone the closers did
     * not finish is killed here) and respawn fresh from snapshot.
     */
    private finishClear() {
        const clearing = this.clearing as { nextMode: SandboxPracticeMode };
        const nextMode = clearing.nextMode;
        this.clearing = null;
        this.tagRoundLive = false;

        {
            // Guarantee the clear: record anyone who spawned mid-sweep,
            // then kill every still-living human (credited to a closer)
            // before the closers themselves are wiped.
            for (const client of this.game.clients) {
                const tank = client.camera?.cameraData.values.player;
                if (!Entity.exists(tank) || !TankBody.isTank(tank) || tank.deletionAnimation) continue;
                this.recordClearHuman(client, tank);
            }
            const killer = this.closers.find(ac => Entity.exists(ac));
            for (const client of this.game.clients) {
                const tank = client.camera?.cameraData.values.player;
                if (!Entity.exists(tank) || !TankBody.isTank(tank) || tank.deletionAnimation
                    || tank.healthData.values.health <= 0) continue;
                this.stripHumanProtection(tank);
                tank.receiveDamage(killer ?? tank, tank.healthData.values.health + 1);
                if (!tank.deletionAnimation) tank.destroy(true);
            }
        }

        for (const ac of this.closers) {
            if (Entity.exists(ac)) ac.destroy(false);
            if (Entity.exists(ac.cameraEntity)) ac.cameraEntity.delete();
        }
        this.closers = [];

        // Wipe projectiles (bullets/drones/minions/traps/necro squares
        // all extend Bullet; destroy(false) keeps barrel drone counts
        // correct), shapes and bosses. ShapeManager refills fresh
        // shapes on its next tick; BossManager respawns on schedule.
        const entities = this.game.entities.inner;
        const snapshot: any[] = [];
        for (let i = 0; i <= this.game.entities.lastId; ++i) {
            const entity = entities[i];
            if (entity && entity.hash !== 0) snapshot.push(entity);
        }
        for (const entity of snapshot) {
            if (entity.hash === 0) continue;
            if (entity instanceof Bullet
                || (entity.entityTags & (EntityTags.isShape | EntityTags.isBoss))) {
                entity.destroy(false);
            }
        }
        for (const base of this.practiceBases) {
            if (Entity.exists(base)) base.destroy(false);
        }
        this.practiceBases = [];
        this.basesMode = null;

        // Bot slots survive (count/names); their tanks do not.
        for (const bot of this.bots) this.despawn(bot);

        this.practiceMode = nextMode;
        this.game.enableAchievements = false;
        this.rebalanceTeams();
        // Bounds for the new mode right away (incl. Tag shrink reset)
        // so bases and spawn placement use the fresh map size.
        this.arena.applyPracticeBounds?.(nextMode);
        this.ensureBases();

        // Cleared humans respawn fresh in the new round; anyone
        // who was in the menu for the whole sweep stays there.
        for (const record of this.clearHumans) this.respawnClearedHuman(record);
        this.clearHumans = [];

        for (const bot of this.bots) this.spawn(bot);
        this.enforceTeams();
        this.game.broadcastMessage("重新開局！", 0xFFE869, 3000, "sandbox_ac_clear");
    }

    private tickBot(bot: BotSlot, tick: number) {
        const tank = bot.tank;
        if (!tank || !Entity.exists(tank) || tank.deletionAnimation
            || tank.healthData.values.health <= 0) {
            // Dead: respawn immediately (same tick) with a new random
            // tank. (TankBody.onDeath already deleted the bare camera
            // because there is no client.)
            bot.inputs.flags = 0;
            bot.inputs.movement.set({ x: 0, y: 0 });
            this.spawn(bot);
            return;
        }

        const pos = tank.positionData.values;
        const archetype = ARCHETYPES[tank.definition.name] ?? DEFAULT_ARCHETYPE;

        // Drop a target that turned godmode / Arena Closer / died, right
        // away rather than at the next scan.
        if (bot.target && !this.isValidTarget(bot, bot.target)) bot.target = null;
        if (bot.farmTarget && (!Entity.exists(bot.farmTarget)
            || (bot.farmTarget as any).deletionAnimation
            || ((bot.farmTarget as any).healthData?.values?.health ?? 0) <= 0)) bot.farmTarget = null;

        if ((tick + bot.scanOffset) % 5 === 0) this.scan(bot, tank);

        const target: any = bot.target ?? bot.farmTarget;
        let moveX = 0, moveY = 0;
        bot.inputs.flags = 0;

        if (target) {
            const tp = target.positionData.values;
            const dx = tp.x - pos.x, dy = tp.y - pos.y;
            const dist = Math.hypot(dx, dy) || 1;
            const ux = dx / dist, uy = dy / dist;

            // True intercept aim: bullet speed from the fastest barrel
            // (bulletAccel + 30 launch, decaying toward accel), solve
            // time-to-target and lead by the target velocity. No wobble.
            const bulletSpeed = Math.max(18,
                ...tank.barrels.map(b => (b as any).bulletAccel || 20)) + 18;
            const flightTicks = dist / bulletSpeed;
            const isDroneTank = ["drone", "necro", "minion"].includes(archetype.build);
            // Drone tanks aim past the target so drones surround it
            // instead of stacking on the near side.
            // Summoner control cycle: attack past the target (left),
            // repel to spread drones/minions out (right), then attack
            // from a flank so they converge from two sides.
            const dronePhase = isDroneTank && bot.target
                ? (tick + bot.scanOffset * 17) % 150 : 0;
            const overshoot = isDroneTank && bot.target && dronePhase < 90 ? 190 : 0;
            const flank = isDroneTank && bot.target && dronePhase >= 115
                ? 260 * bot.strafeDir : 0;
            bot.inputs.mouse.set({
                x: tp.x + (target.velocity?.x ?? 0) * flightTicks + ux * overshoot - uy * flank,
                y: tp.y + (target.velocity?.y ?? 0) * flightTicks + uy * overshoot + ux * flank,
            });

            const fireRange = bot.target
                ? (archetype.build === "sniper" ? VIEW_RANGE : 1250)
                : 1000;
            if (dist < fireRange) {
                bot.inputs.flags |= InputFlags.leftclick;
                // Dual-Barrel's second cannon fires on right click; Firework
                // shells detonate on right click, pulse it periodically.
                if (tank.definition.barrels.some(b => b.fireButton === "right")) {
                    bot.inputs.flags |= InputFlags.rightclick;
                } else if (tank.definition.name === "Firework" && tick % 50 < 2) {
                    bot.inputs.flags |= InputFlags.rightclick;
                } else if (isDroneTank && bot.target
                        && (dist < 340 || (dronePhase >= 90 && dronePhase < 115))) {
                    // Repel: spread drones/minions, or push a close
                    // enemy back instead of being rammed through.
                    bot.inputs.flags &= ~InputFlags.leftclick;
                    bot.inputs.flags |= InputFlags.rightclick;
                }
            }

            const hpFrac = tank.healthData.values.health / tank.healthData.values.maxHealth;
            const lowHp = hpFrac < 0.3;
            const targetHpFrac = bot.target
                ? bot.target.healthData.values.health / bot.target.healthData.values.maxHealth
                : 1;
            if (archetype.range === 0 && bot.target && !lowHp) {
                // Rammer / booster: intercept course, not tail-chase.
                const t = Math.min(dist / 9, 45);
                const ix = tp.x + (target.velocity?.x ?? 0) * t - pos.x;
                const iy = tp.y + (target.velocity?.y ?? 0) * t - pos.y;
                const im = Math.hypot(ix, iy) || 1;
                moveX = ix / im; moveY = iy / im;
            } else {
                // Chase a wounded target closer; keep distance otherwise.
                const preferred = (bot.target ? archetype.range || 620 : 460)
                    * (targetHpFrac < 0.35 ? 0.72 : 1);
                let radial = 0;
                if (lowHp && bot.target) radial = -1.25; // real retreat
                else if (dist > preferred + 70) radial = 1;
                else if (dist < preferred - 70) radial = -1;
                if (tick >= bot.strafeUntilTick) {
                    bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
                    bot.strafeUntilTick = tick + 38 + Math.floor(Math.random() * 45);
                }
                const strafe = lowHp && bot.target ? 0.3
                    : archetype.range === 0 ? 0.25 : 0.7;
                moveX = ux * radial - uy * strafe * bot.strafeDir;
                moveY = uy * radial + ux * strafe * bot.strafeDir;
            }
        } else {
            // Nothing to fight or farm: wander to a random point.
            if (tick >= bot.wanderUntilTick
                || Math.hypot(bot.wanderX - pos.x, bot.wanderY - pos.y) < 160) {
                bot.wanderX = (Math.random() - 0.5) * this.arena.width * 0.8;
                bot.wanderY = (Math.random() - 0.5) * this.arena.height * 0.8;
                bot.wanderUntilTick = tick + 250;
            }
            const dx = bot.wanderX - pos.x, dy = bot.wanderY - pos.y;
            const dist = Math.hypot(dx, dy) || 1;
            moveX = dx / dist; moveY = dy / dist;
            bot.inputs.mouse.set({ x: pos.x + moveX * 300, y: pos.y + moveY * 300 });
        }

        // Practice 2/4 Teams: low-HP bots retreat to their own base,
        // heal there (healInBases), then head back out. Aim/fire at
        // the current target is kept while retreating.
        if (this.hasBases && bot.teamIndex !== null) {
            const hpFrac = tank.healthData.values.health / tank.healthData.values.maxHealth;
            if (!bot.retreating && hpFrac < 0.35) bot.retreating = true;
            else if (bot.retreating && hpFrac > 0.85) bot.retreating = false;
            if (bot.retreating) {
                const geo = this.baseGeometry(bot.teamIndex);
                if (geo) {
                    const dx = geo.cx - pos.x, dy = geo.cy - pos.y;
                    const dist = Math.hypot(dx, dy);
                    if (this.insideBase(bot.teamIndex, pos.x, pos.y) && dist < 120) {
                        moveX = 0; moveY = 0; // sit in base and heal
                    } else if (dist > 1) {
                        moveX = dx / dist; moveY = dy / dist;
                    }
                    if (!target) {
                        bot.inputs.mouse.set({ x: pos.x + moveX * 300, y: pos.y + moveY * 300 });
                    }
                }
            }
        } else {
            bot.retreating = false;
        }

        // Stealth camping (Stalker / Ambusher / Landmine): invisibility
        // only builds while still and not firing, which the generic
        // chase/farm behaviour never allows. So: pick a camp spot,
        // sit there invisible, track the nearest enemy with aim only,
        // and ambush when they come in range (snipers shoot from
        // stillness, Landmine charges). Relocate if nobody comes.
        // Low HP / base retreat keeps normal behaviour.
        const stealth = !!tank.definition.flags.invisibility;
        let stealthCamped = false;
        if (stealth && !bot.retreating
            && tank.healthData.values.health / tank.healthData.values.maxHealth >= 0.35) {
            const isRamStealth = archetype.range === 0;
            const ambushRange = isRamStealth ? 300 : 1080;
            const enemyDist = bot.target
                ? Math.hypot(bot.target.positionData.values.x - pos.x,
                    bot.target.positionData.values.y - pos.y)
                : Infinity;
            if (enemyDist > ambushRange) {
                // Nobody in ambush range: go camp / stay camped.
                if (tick >= bot.campUntilTick) {
                    // Camp where players farm: near a shape cluster,
                    // offset so the bot is not sitting on the shapes
                    // (and not shooting them -- fire is cleared below).
                    const farm = this.tickFarm.length
                        ? this.tickFarm[Math.floor(Math.random() * this.tickFarm.length)] : null;
                    if (farm) {
                        const a = Math.random() * Math.PI * 2;
                        bot.campX = farm.positionData.values.x + Math.cos(a) * 520;
                        bot.campY = farm.positionData.values.y + Math.sin(a) * 520;
                    } else {
                        bot.campX = (Math.random() - 0.5) * this.arena.width * 0.62;
                        bot.campY = (Math.random() - 0.5) * this.arena.height * 0.62;
                    }
                    bot.campUntilTick = tick + 45 * 25; // ~45s per spot
                }
                const cdx = bot.campX - pos.x, cdy = bot.campY - pos.y;
                const campDist = Math.hypot(cdx, cdy);
                bot.inputs.flags &= ~(InputFlags.leftclick | InputFlags.rightclick);
                if (campDist > 90) {
                    moveX = cdx / campDist; moveY = cdy / campDist;
                } else {
                    moveX = 0; moveY = 0; // sit still -> fade invisible
                    stealthCamped = true;
                }
                if (!bot.target) {
                    // No enemy known: slow barrel sweep while hidden.
                    const sweep = tick / 90 + bot.aimWobblePhase;
                    bot.inputs.mouse.set({
                        x: pos.x + Math.cos(sweep) * 400,
                        y: pos.y + Math.sin(sweep) * 400,
                    });
                }
                // else keep the intercept aim set above (aiming does
                // not break invisibility; only moving/firing does).
            } else if (!isRamStealth) {
                // Sniper ambush: fire from stillness, no strafing.
                moveX = 0; moveY = 0;
            }
            // Landmine in range: keep the ram intercept from above.
        }

        // Bullet dodging: scan enemy projectiles every other tick,
        // evade perpendicular to any whose closest approach would hit.
        const dodgeEvery = this.bots.length > 12 ? 3 : 2;
        if ((tick + bot.scanOffset) % dodgeEvery === 0) {
            bot.evadeX = 0; bot.evadeY = 0;
            const myTeam = tank.relationsData.values.team;
            const mySize = tank.physicsData.values.size;
            for (const e of this.tickBullets) {
                if (e.relationsData.values.team === myTeam) continue;
                if (e.relationsData.values.owner === tank) continue;
                const dx = pos.x - e.positionData.values.x;
                const dy = pos.y - e.positionData.values.y;
                if (dx * dx + dy * dy > 680 * 680) continue;
                const vx = e.velocity?.x ?? 0, vy = e.velocity?.y ?? 0;
                const v2 = vx * vx + vy * vy;
                if (v2 < 9) continue;
                const tca = (dx * vx + dy * vy) / v2; // ticks to closest approach
                if (tca < 0 || tca > 24) continue;
                if (stealthCamped && tca > 7) continue;
                const cx = dx - vx * tca, cy = dy - vy * tca;
                const miss = Math.hypot(cx, cy);
                const danger = mySize + e.physicsData.values.size + 34;
                if (miss > danger) continue;
                const vm = Math.sqrt(v2);
                // Perpendicular, away from the bullet path.
                let px = -vy / vm, py = vx / vm;
                if (px * cx + py * cy < 0) { px = -px; py = -py; }
                const weight = (1 - tca / 24) * (1 - miss / danger) * 2.2;
                bot.evadeX += px * weight;
                bot.evadeY += py * weight;
            }
        }
        if (bot.evadeX || bot.evadeY) {
            moveX = moveX * 0.3 + bot.evadeX;
            moveY = moveY * 0.3 + bot.evadeY;
        }

        // Flee Arena Closer / godmode tanks: they are not valid targets,
        // but contact with an AC still kills, so keep clear of them.
        for (const other of this.tickPlayers) {
            if (other === tank || !Entity.exists(other) || other.deletionAnimation) continue;
            if (!other.arenaCloserForm && !other.isInvulnerable) continue;
            const dx = pos.x - other.positionData.values.x;
            const dy = pos.y - other.positionData.values.y;
            const dist = Math.hypot(dx, dy);
            const safe = other.arenaCloserForm ? 780 : 520;
            if (dist > 0 && dist < safe) {
                const w = (1 - dist / safe) * 2.6;
                moveX += dx / dist * w;
                moveY += dy / dist * w;
            }
        }

        // Steer back inside the arena near the border (not while
        // retreating: bases sit on the border itself).
        if (!bot.retreating) {
            const boundX = this.arena.width / 2 - 260;
            const boundY = this.arena.height / 2 - 260;
            if (pos.x > boundX) moveX -= 1.2;
            if (pos.x < -boundX) moveX += 1.2;
            if (pos.y > boundY) moveY -= 1.2;
            if (pos.y < -boundY) moveY += 1.2;
        }

        const mag = Math.hypot(moveX, moveY);
        if (mag > 0.01) {
            bot.inputs.movement.set({ x: moveX / mag, y: moveY / mag });
            // Movement direction flags: invisibility / addon logic reads
            // these as well as the movement vector.
            if (moveY < -0.35) bot.inputs.flags |= InputFlags.up;
            if (moveY > 0.35) bot.inputs.flags |= InputFlags.down;
            if (moveX < -0.35) bot.inputs.flags |= InputFlags.left;
            if (moveX > 0.35) bot.inputs.flags |= InputFlags.right;
        } else {
            bot.inputs.movement.set({ x: 0, y: 0 });
        }
    }

    private isValidTarget(bot: BotSlot, other: TankBody): boolean {
        if (other === bot.tank
            || !Entity.exists(other)
            || other.deletionAnimation
            || other.healthData.values.health <= 0
            || other.isInvulnerable
            || other.arenaCloserForm) return false;
        // Practice modes: only attack the enemy team.
        if (this.practiceMode !== "none") {
            const otherIdx = this.teamIndexOf(other);
            if (otherIdx === null || otherIdx === bot.teamIndex) return false;
        }
        return true;
    }

    private scan(bot: BotSlot, tank: TankBody) {
        const pos = tank.positionData.values;
        // Necromancer family with almost no squares should farm first.
        const droneCount = tank.barrels.reduce((sum, b) => sum + ((b as any).droneCount || 0), 0);
        const needsSquares = !!tank.definition.flags.canClaimSquares && droneCount < 4;

        let best: TankBody | null = null;
        let bestScore = Infinity;
        if (!needsSquares) {
            for (const other of this.tickPlayers) {
                if (!this.isValidTarget(bot, other)) continue;
                const dx = other.positionData.values.x - pos.x;
                const dy = other.positionData.values.y - pos.y;
                const dist = Math.hypot(dx, dy);
                if (dist > VIEW_RANGE) continue;
                // Prefer humans, wounded targets, and focus fire with
                // teammates already on the same target; stick to the
                // current target unless clearly better.
                const isHuman = !!other.cameraEntity.getClient();
                const hpFrac = other.healthData.values.health
                    / other.healthData.values.maxHealth;
                let score = dist * (isHuman ? 0.55 : 1) * (0.4 + 0.6 * hpFrac);
                if (this.bots.some(b => b !== bot && b.target === other
                    && (this.practiceMode === "none" || b.teamIndex === bot.teamIndex))) {
                    score *= 0.72;
                }
                if (bot.target === other) score *= 0.78;
                if (score < bestScore) { bestScore = score; best = other; }
            }
        }
        bot.target = best;
        if (best) { bot.farmTarget = null; return; }

        // No player to fight: nearest boss, else nearest shape to farm.
        let bestBoss: any = null, bestBossDist = VIEW_RANGE;
        let bestShape: any = null, bestShapeDist = VIEW_RANGE;
        for (const entity of this.tickFarm) {
            const isBoss = !!(entity.entityTags & EntityTags.isBoss);
            const isShape = !!(entity.entityTags & EntityTags.isShape);
            if (!isBoss && !isShape) continue;
            const dx = entity.positionData.values.x - pos.x;
            const dy = entity.positionData.values.y - pos.y;
            const dist = Math.hypot(dx, dy);
            if (isBoss && dist < bestBossDist) { bestBossDist = dist; bestBoss = entity; }
            if (isShape && dist < bestShapeDist) { bestShapeDist = dist; bestShape = entity; }
        }
        bot.farmTarget = bestBoss ?? bestShape;
    }
}
