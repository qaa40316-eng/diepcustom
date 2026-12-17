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

import * as util from "../../util";

import type GameServer from "../../Game";
import type { CameraEntity } from "../../Native/Camera";

import AbstractShape from "../Shape/AbstractShape";
import AbstractBoss from "../Boss/AbstractBoss";
import NecromancerSquare from "./Projectile/NecromancerSquare";
import LivingEntity from "../Live";
import ObjectEntity from "../Object";
import Barrel from "./Barrel";

import { Color, StyleFlags, StatCount, Tank, CameraFlags, Stat, InputFlags, PhysicsFlags, PositionFlags, NameFlags, HealthFlags, EntityTags } from "../../Const/Enums";
import { Entity } from "../../Native/Entity";
import { NameGroup, ScoreGroup } from "../../Native/FieldGroups";
import { Addon, AddonById, createCandySwirl } from "./Addons";
import { getTankById, TankDefinition, visibilityRateDamage } from "../../Const/TankDefinitions";
import { sendAchievementEvent } from "../../Const/Achievements";
import { DevTank } from "../../Const/DevTankDefinitions";
import { Inputs } from "../AI";
import { ArenaState } from "../../Native/Arena";
import { AccessLevel, maxPlayerLevel } from "../../config";

/**
 * Abstract type of entity which barrels can connect to.
 * - `cameraEntity` is required and must be a `Camera`
 */
export type BarrelBase = ObjectEntity & { cameraEntity: CameraEntity, reloadTime: number, inputs: Inputs };

/**
 * The Tank Body, which could also be called the Player class, converts defined
 * tank data into diep entities. Controls speeds, barrels, addons, and names.
 * Created for each spawn.
 */
export default class TankBody extends LivingEntity implements BarrelBase {
    /** Always existant name field group, present on all tanks. */
    public nameData: NameGroup = new NameGroup(this);
    /** Always existant score field group, present on all tanks. */
    public scoreData: ScoreGroup = new ScoreGroup(this);

    /** The camera entity which stores stats and level data about the tank. */
    public cameraEntity: CameraEntity;
    /** The inputs of the client, lets the barrels know when to shoot etc. */
    public inputs: Inputs;

    /** The tank's barrels, if any. */
    public barrels: Barrel[] = [];
    /** The tank's addons, if any. */
    private addons: Addon[] = [];

    /** Size of the tank at level 1. Defined by tank loader.  */
    public baseSize = 50;
    /** The definition of the currentTank */
    public definition: TankDefinition = getTankById(Tank.Basic) as TankDefinition;
    /** Reload time base, used for barrel's reloads. */
    public reloadTime = 15;
    /** The current tank definition / tank id. */
    private _currentTank: Tank | DevTank = Tank.Basic;
    /** Sets tanks to be invulnerable - example, godmode, or AC */
    public isInvulnerable: boolean = false;
    /** Secret Space-key Arena Closer form (1:1 size, permanent invulnerability). */
    public arenaCloserForm: boolean = false;
    /** XP earned while in Arena Closer form; kept fully separate from player XP. */
    public arenaCloserScore: number = 0;
    /** True while toggleArenaCloserForm is swapping tanks (suppresses achievements). */
    public arenaCloserTransition: boolean = false;
    private preArenaCloserTank: Tank | DevTank = Tank.Basic;
    private preArenaCloserColor: Color = Color.Tank;
    private preArenaCloserInvulnerable: boolean = false;
    private preArenaCloserName: string = "";
    private preArenaCloserHighlightedName: boolean = false;
    private preArenaCloserLevel: number = 1;
    private preArenaCloserScore: number = 0;
    private preArenaCloserScoreReward: number = 0;
    private preArenaCloserStatsAvailable: number = 0;
    private preArenaCloserStatLevels: number[] = [];
    private preArenaCloserHealth: number = 0;
    private preArenaCloserLevelbarProgress: number = 0;
    private preArenaCloserLevelbarMax: number = 0;
    private preArenaCloserFieldFactor: number = 1;
    /** Last mouse world position / tick it changed, for AC idle rotation. */
    private lastMouseX: number = NaN;
    private lastMouseY: number = NaN;
    private lastMouseMoveTick: number = 0;
    private arenaCloserIdleAngle: number = 0;

    public constructor(game: GameServer, camera: CameraEntity, inputs: Inputs) {
        super(game);
        this.cameraEntity = camera;
        this.inputs = inputs;

        this.physicsData.values.size = 50;
        this.physicsData.values.sides = 1;
        this.styleData.values.color = Color.Tank;

        this.relationsData.values.team = camera;
        this.relationsData.values.owner = camera;

        this.cameraEntity.cameraData.spawnTick = game.tick;
        this.cameraEntity.cameraData.flags |= CameraFlags.showingDeathStats;
        this.cameraEntity.cameraData.killedBy = "";

        // spawn protection
        this.styleData.values.flags |= StyleFlags.isFlashing;
        this.damageReduction = 0;
        if (this.game.playersOnMap) this.setGlobalEntity();

        this.damagePerTick = 5;
        this.maxDamageMultiplier = 6;
        this.setTank(Tank.Basic);

        this.entityTags |= EntityTags.isTank;
    }

    public static isTank(entity: Entity | null | undefined): entity is TankBody {
        if (!ObjectEntity.isObject(entity)) return false;

        return !!(entity.entityTags & EntityTags.isTank);
    }

    /** The current tank type / tank id. */
    public get currentTank() {
        return this._currentTank;
    }

    /** This method allows for changing the current tank. */
    public setTank(id: Tank | DevTank) {
        // Delete old barrels and addons
        for (let i = 0; i < this.children.length; ++i) {
            this.children[i].isChild = false;
            this.children[i].delete();
        }

        this.children = [];
        this.barrels = [];
        this.addons = [];

        // Get the new tank data
        const tank = getTankById(id);
        const camera = this.cameraEntity;

        if (!tank) throw new TypeError(`Invalid tank ID: ${tank}`);

        this.definition = tank;
        if (!Entity.exists(camera)) throw new Error("No camera");

        this.physicsData.sides = tank.sides;
        this.styleData.opacity = 1.0;

        for (let i: Stat = 0; i < StatCount; ++i) {
            const { name, max } = tank.stats[i];

            camera.cameraData.statLimits[i] = max;
            camera.cameraData.statNames[i] = name;
            if (camera.cameraData.statLevels[i] > max) {
                camera.cameraData.statsAvailable += (camera.cameraData.statLevels[i] - (camera.cameraData.statLevels[i] = max));
            }
        }

        // Size ratios
        // Parenthesize: without it, `override ?? sides === 4 ? ...` parses
        // as `(override ?? sides === 4) ? ...`, so any truthy override
        // (e.g. Decade's 67) wrongly yielded the 4-sided size 45.96.
        this.baseSize = tank.baseSizeOverride ?? (tank.sides === 4 ? Math.SQRT2 * 32.5 : tank.sides === 16 ? Math.SQRT2 * 25 : 50);
        this.physicsData.size = this.baseSize * this.scaleFactor;
        this.physicsData.absorbtionFactor = this.isInvulnerable ? 0 : tank.absorbtionFactor;

        if (tank.absorbtionFactor === 0) this.positionData.flags |= PositionFlags.canMoveThroughWalls;
        else if (this.positionData.flags & PositionFlags.canMoveThroughWalls) this.positionData.flags ^= PositionFlags.canMoveThroughWalls;

        camera.cameraData.tank = this._currentTank = id;

        // Build addons, then tanks, then addons.
        const preAddon = tank.preAddon;
        if (preAddon) {
            const AddonConstructor = AddonById[preAddon];
            if (AddonConstructor) this.addons.push(new AddonConstructor(this));
        }

        for (const barrel of tank.barrels) {
            this.barrels.push(new Barrel(this, barrel));
        }

        const postAddon = tank.postAddon;
        if (postAddon) {
            const AddonConstructor = AddonById[postAddon];
            if (AddonConstructor) this.addons.push(new AddonConstructor(this));
        }

        // Christmas candy skin (server child entities, sent only to
        // Christmas viewers; see createCandySwirl). Rebuilt on every
        // setTank because children are wiped above; covers players,
        // bots, Dominators, Mothership and Arena Closer form.
        // Candy pinwheel is a smooth client overlay now (server
        // child blades were serrated/ugly); see /api/candy-entities.

        // Yeah, yeah why not
        this.cameraEntity.cameraData.tankOverride = tank.name;
        camera.setFieldFactor(tank.fieldFactor);

        this.scale(1); // Update addons and etc
        this.calculateStatData(); // Re-calculate everything once this is done

        const client = camera.getClient();
        if (client) {
            if (tank.upgradeMessage) client.notify(tank.upgradeMessage, 0x000000, 10000);
            
            if (this.game.enableAchievements && !this.arenaCloserForm && !this.arenaCloserTransition) {
                sendAchievementEvent(client, "classChange", {
                    "class": id
                });
            }
        }
    }

    /** See LivingEntity.onKill */
    public onKill(entity: LivingEntity, weapon: LivingEntity) {
        if (Entity.exists(this.cameraEntity.cameraData.values.player) && entity !== this) {
            this.cameraEntity.addScore(entity.scoreReward);
        }

        const client = this.cameraEntity.getClient();
        if (client) {
            if (entity.nameData && !(entity.nameData.values.flags & NameFlags.hiddenName)) {
                client.notify(`You've killed ${entity.nameData.values.name || "an unnamed tank"}`);
            }

            if (this.game.enableAchievements && !this.arenaCloserForm) {
                const victimIsTank = TankBody.isTank(entity);

                sendAchievementEvent(client, "kill", {
                    "weapon.isTank": TankBody.isTank(weapon),
                    "victim.arenaMobID": entity.arenaMobID,
                    "victim.isTank": victimIsTank,
                    "victim.isBoss": AbstractBoss.isBoss(entity),
                    "victim.isShiny": !!(entity.entityTags & EntityTags.isShiny),
                    "class": this.currentTank,
                    "victim.class": victimIsTank ? entity.currentTank : -1
                });
            }
        }

        // TODO(ABC):
        // This is actually not how necromancers claim squares.
        if (entity.arenaMobID === "square" && this.definition.flags.canClaimSquares && this.barrels.length) {
            // If can claim, pick a random barrel that has drones it can still shoot, then shoot
            const MAX_DRONES_PER_BARREL = 11 + this.cameraEntity.cameraData.values.statLevels.values[Stat.Reload];
            const barrelsToShoot = this.barrels.filter((e) => e.definition.bullet.type === "necrodrone" && e.droneCount < MAX_DRONES_PER_BARREL);

            if (barrelsToShoot.length) {
                const barrelToShoot = util.randomFrom(barrelsToShoot);

                // No destroy it on the next tick to make it look more like the way diep does it.
                entity.destroy(true);
                if (entity.deletionAnimation) {
                    entity.deletionAnimation.frame = 0;
                    entity.styleData.opacity = 1;
                    entity.healthData.flags = HealthFlags.hiddenHealthbar
                }

                const sunchip = NecromancerSquare.fromShape(barrelToShoot, this, this.definition, entity as AbstractShape);
            }
        }
    }

    /** See TankBody.isInvulnerable */
    public setInvulnerability(invulnerable: boolean) {
        if (this.styleData.flags & StyleFlags.isFlashing) this.styleData.flags ^= StyleFlags.isFlashing;

        if (this.isInvulnerable === invulnerable) return;

        if (invulnerable) {
            this.damageReduction = 0.0;
            this.physicsData.absorbtionFactor = 0.0;
        } else {
            this.damageReduction = 1.0;
            this.physicsData.absorbtionFactor = this.definition.absorbtionFactor;
        }

        this.isInvulnerable = invulnerable;
    }

    /**
     * Toggles the secret 1:1 Arena Closer form (Space key, all gamemodes).
     * In form: name "Arena Closer", original AC stats (level 300, stats
     * 7/7/7/7/7/0/0/0, speed 5, health 10000, body damage 45, grey),
     * no stat allocation, XP tracked separately (arenaCloserScore) and
     * never unlocks achievements or player progression. Toggling back
     * restores the exact player tank/name/level/score/stats/health.
     * Returns new state.
     */
    public toggleArenaCloserForm(): boolean {
        const camera = this.cameraEntity;
        this.arenaCloserTransition = true;
        try {
            if (!this.arenaCloserForm) {
                // Save full player state before swapping.
                this.preArenaCloserTank = this._currentTank;
                this.preArenaCloserColor = this.styleData.values.color;
                this.preArenaCloserInvulnerable = this.isInvulnerable;
                this.preArenaCloserName = this.nameData.values.name;
                this.preArenaCloserHighlightedName = !!(this.nameData.values.flags & NameFlags.highlightedName);
                this.preArenaCloserLevel = camera.cameraData.values.level;
                this.preArenaCloserScore = camera.cameraData.values.score;
                this.preArenaCloserScoreReward = this.scoreReward;
                this.preArenaCloserStatsAvailable = camera.cameraData.values.statsAvailable;
                this.preArenaCloserStatLevels = Array.from(camera.cameraData.values.statLevels.values);
                this.preArenaCloserHealth = this.healthData.values.health;
                this.preArenaCloserLevelbarProgress = camera.cameraData.values.levelbarProgress;
                this.preArenaCloserLevelbarMax = camera.cameraData.values.levelbarMax;
                this.preArenaCloserFieldFactor = this.definition.fieldFactor;

                this.arenaCloserForm = true;
                this.setTank(Tank.ArenaCloser);
                // Original Arena Closer stats (see Misc/ArenaCloser): level 300,
                // MovementSpeed..BulletSpeed = 7, rest 0, no points to allocate.
                // Assigned directly (not setLevel/setStat) so no level/stat
                // achievements fire and player progression is untouched.
                camera.cameraData.level = 300;
                camera.cameraData.levelbarProgress = 0;
                camera.cameraData.levelbarMax = 0;
                for (let i: Stat = 0; i < StatCount; ++i) {
                    camera.cameraData.statLevels[i] = i < Stat.BodyDamage ? 7 : 0;
                }
                camera.cameraData.statsAvailable = 0;
                // Display only the separate AC XP pool.
                camera.cameraData.score = this.arenaCloserScore;
                this.scoreData.score = this.arenaCloserScore;
                this.scoreReward = 0;
                this.nameData.name = this.arenaCloserDisplayName();
                // White name like a real Arena Closer: clear the golden
                // highlightedName flag sandbox cheats set on the player.
                this.nameData.flags &= ~NameFlags.highlightedName;
                // 1:1 with a real Arena Closer: BASE_SIZE 175 (see Misc/ArenaCloser)
                if (this.physicsData.values.size > 0) this.scale(175 / this.physicsData.values.size);
                this.styleData.color = Color.Neutral;
                this.positionData.values.flags |= PositionFlags.canMoveThroughWalls;
                // No canEscapeArena for player AC form: the entity ran
                // past the border while the view stayed clamped, so the
                // body looked stuck on the edge with the real position
                // outside (user report 2026-12-17). NPC Arena Closers
                // keep the flag (they spawn outside).
                this.setInvulnerability(true);
                this.calculateStatData();
                this.healthData.health = this.healthData.values.maxHealth; // 10000
            } else {
                this.arenaCloserForm = false;
                this.setTank(this.preArenaCloserTank);
                // Restore exact player progression; AC XP stays in its pool.
                camera.cameraData.level = this.preArenaCloserLevel;
                camera.cameraData.levelbarProgress = this.preArenaCloserLevelbarProgress;
                camera.cameraData.levelbarMax = this.preArenaCloserLevelbarMax;
                // setTank() above ran while level was still 300, so it
                // computed FOV for level 300 (super wide). Recompute now
                // that the player level is restored, using the saved
                // pre-AC fieldFactor.
                camera.setFieldFactor(this.preArenaCloserFieldFactor);
                for (let i: Stat = 0; i < StatCount; ++i) {
                    camera.cameraData.statLevels[i] = this.preArenaCloserStatLevels[i] ?? 0;
                }
                camera.cameraData.statsAvailable = this.preArenaCloserStatsAvailable;
                camera.cameraData.score = this.preArenaCloserScore;
                this.scoreData.score = this.preArenaCloserScore;
                this.scoreReward = this.preArenaCloserScoreReward;
                this.nameData.name = this.preArenaCloserName;
                // Restore the golden sandbox name if the player had cheated
                // (client state is authoritative: covers cheats/golden-name
                // toggles used while in AC form).
                const client = camera.getClient();
                if (client ? client.hasCheated() : this.preArenaCloserHighlightedName) this.nameData.flags |= NameFlags.highlightedName;
                else this.nameData.flags &= ~NameFlags.highlightedName;
                // Restore level-appropriate size: baseSize * 1.01^(level-1)
                const target = this.baseSize * Math.pow(1.01, this.preArenaCloserLevel - 1);
                if (this.physicsData.values.size > 0) this.scale(target / this.physicsData.values.size);
                this.styleData.color = this.preArenaCloserColor;
                this.physicsData.values.flags &= ~PhysicsFlags.canEscapeArena;
                this.setInvulnerability(this.preArenaCloserInvulnerable);
                this.calculateStatData();
                this.healthData.health = Math.min(this.preArenaCloserHealth, this.healthData.values.maxHealth);
            }
        } finally {
            this.arenaCloserTransition = false;
        }
        this.entityState |= 1;
        return this.arenaCloserForm;
    }

    /**
     * Display name in Arena Closer form. Past 1.00m the trailing space
     * alternates at every 0.01m display boundary (same units formula
     * as the client's formatMillions): the WASM client caches rendered
     * name/score text and only redraws it when the 0.1m string, name
     * or tank changes, so the client's exact-score rewrite (1.0m ->
     * 1.01m) never re-ran between 100k steps -- toggling form changed
     * name+tank, forced a redraw, and the display jumped straight to
     * the exact value. Alternating an invisible trailing space at
     * each 0.01m boundary invalidates that cache exactly when the
     * two-decimal display should increment. Client name matching
     * trims, so identity matching is unaffected.
     */
    public arenaCloserDisplayName(): string {
        if (this.arenaCloserScore < 1e6) return "Arena Closer";
        const units = Math.ceil((this.arenaCloserScore - 5000) / 10000);
        return units % 2 ? "Arena Closer " : "Arena Closer";
    }

    /** See LivingEntity.receiveDamage */
    public receiveDamage(source: LivingEntity, amount: number): void {
        if (amount > 0 && this.damageReduction !== 0) {
            if (this.game.tick !== this.lastDamageTick && this.styleData.values.opacity < 1) {
                this.styleData.opacity += visibilityRateDamage;
            }

            if (this.styleData.values.opacity > 1) this.styleData.opacity = 1;
        }

        super.receiveDamage(source, amount);

    }

    public calculateStatData() {
        // Body damage
        this.damagePerTick = this.cameraEntity.cameraData.statLevels[Stat.BodyDamage] + 5 + (this.definition.bodyDamage ?? 0);

        // Max health
        const maxHealthCache = this.healthData.values.maxHealth;
        this.healthData.maxHealth = this.definition.maxHealth + 2 * (this.cameraEntity.cameraData.values.level - 1) + this.cameraEntity.cameraData.values.statLevels.values[Stat.MaxHealth] * 20;
        if (this.healthData.values.health === maxHealthCache) this.healthData.health = this.healthData.maxHealth; // just in case
        else if (this.healthData.values.maxHealth !== maxHealthCache) {
            this.healthData.health *= this.healthData.values.maxHealth / maxHealthCache
        }

        // Regen
        this.regenPerTick = (this.healthData.values.maxHealth * 4 * this.cameraEntity.cameraData.values.statLevels.values[Stat.HealthRegen] + this.healthData.values.maxHealth) / 25000;

        // Reload
        this.reloadTime = 15 * Math.pow(0.914, this.cameraEntity.cameraData.values.statLevels.values[Stat.Reload]);

        // Movement speed
        this.cameraEntity.cameraData.movementSpeed =
        this.definition.speed * 2.55 * Math.pow(1.07, this.cameraEntity.cameraData.values.statLevels.values[Stat.MovementSpeed]) / Math.pow(1.015, this.cameraEntity.cameraData.values.level - 1);

        for (const barrel of this.barrels) barrel.calculateStatData();

        if (this.arenaCloserForm) {
            // Original Arena Closer values (see Misc/ArenaCloser).
            this.damagePerTick = 45;
            this.cameraEntity.cameraData.movementSpeed = 5;
            this.healthData.maxHealth = 10000;
            if (this.healthData.values.health > 10000) this.healthData.health = 10000;
            this.regenPerTick = 10000 / 25000;
        }
    }

    /** See LivingEntity.onDeath */
    public onDeath(killer: LivingEntity) {
        const client = this.cameraEntity.getClient();
        if (!client) return this.cameraEntity.delete();
        if (!(this.cameraEntity.cameraData.player === this)) return;
        this.cameraEntity.spectatee = killer;
        this.cameraEntity.cameraData.killedBy = (killer.nameData && killer.nameData.values.name) || "";
    }

    /** Destroys the tank body. Extends LivivingEntity.destroy(animate); */
    public destroy(animate=true) {
        // Stats etc
        if (!animate && Entity.exists(this.cameraEntity)) {
            if (this.cameraEntity.cameraData.player === this) {
                this.cameraEntity.cameraData.deathTick = this.game.tick;
                this.cameraEntity.cameraData.respawnLevel = Math.min(Math.max(this.cameraEntity.cameraData.values.level - 1, 1), Math.floor(Math.sqrt(this.cameraEntity.cameraData.values.level) * 3.2796));
            }

            // Wipe this nonsense
            this.barrels = [];
            this.addons = [];
        }
        super.destroy(animate);
    }

    public delete() {
        if (this.cameraEntity.cameraData.values.player === this) this.cameraEntity.cameraData.FOV = 0.4;
        super.delete();
    }

    /** Clamp after physics integration too, so pushing into the
     * border cannot transiently cross it between ticks. */
    public applyPhysics() {
        super.applyPhysics();
        if (this.arenaCloserForm) {
            const arena = this.game.arena.arenaData.values;
            const size = this.physicsData.values.size;
            const pos = this.positionData.values;
            pos.x = Math.max(arena.leftX + size, Math.min(arena.rightX - size, pos.x));
            pos.y = Math.max(arena.topY + size, Math.min(arena.bottomY - size, pos.y));
        }
    }

    public tick(tick: number) {
        const mouseAngle = Math.atan2(this.inputs.mouse.y - this.positionData.values.y, this.inputs.mouse.x - this.positionData.values.x);
        const mouseMoved = this.inputs.mouse.x !== this.lastMouseX || this.inputs.mouse.y !== this.lastMouseY;
        if (mouseMoved) {
            this.lastMouseX = this.inputs.mouse.x;
            this.lastMouseY = this.inputs.mouse.y;
            this.lastMouseMoveTick = tick;
            this.arenaCloserIdleAngle = mouseAngle;
        }
        if (this.arenaCloserForm && !mouseMoved && tick - this.lastMouseMoveTick >= 25) {
            // Like original AC passiveRotation (AI.PASSIVE_ROTATION = 0.01/tick):
            // barrel slowly rotates on its own while mouse is idle (~1s).
            this.arenaCloserIdleAngle -= 0.01;
            this.positionData.angle = this.arenaCloserIdleAngle;
            // Force angle dirty every tick so update packet always carries
            // the rotating angle even when not firing (client barrel visual).
            this.positionData.state[2] |= 1;
            this.entityState |= 1;
        } else {
            if (this.arenaCloserForm) this.arenaCloserIdleAngle = mouseAngle;
            this.positionData.angle = mouseAngle;
        }

        if (this.arenaCloserForm) {
            // Force yellow every tick: team/domination modes set team color
            // via TeamEntity.setTeam; setter marks style dirty for client.
            this.styleData.color = Color.Neutral;
            // Force name dirty every tick (like color): direct values.name
            // assignment bypassed the setter, so other clients kept showing
            // the original nickname above the tank while self HUD/leaderboard
            // (reading values) showed "Arena Closer".
            this.nameData.values.name = this.arenaCloserDisplayName();
            // Keep the name white: sandbox cheats set highlightedName
            // (golden font); a real Arena Closer's name is white.
            this.nameData.flags &= ~NameFlags.highlightedName;
            this.nameData.state[1] |= 1;
            this.entityState |= 1;
            if (!this.isInvulnerable) this.setInvulnerability(true);
            if (this.physicsData.values.size !== 175 && this.physicsData.values.size > 0) this.scale(175 / this.physicsData.values.size);
        } else if (this.isInvulnerable) {
            if (this.game.clients.size !== 1 || this.game.arena.isOpen() === false) {
                // not for ACs
                const client = this.cameraEntity.getClient();
                if (client && client.accessLevel < AccessLevel.FullAccess) this.setInvulnerability(false);
            }
        }

        if (this.deletionAnimation || this.inputs.deleted) this.regenPerTick = 0;

        super.tick(tick);

        // Player AC form must stay fully inside the arena: generic
        // keepInArena only clamps the centre to bounds + 200 padding,
        // and AC radius is 175, so the whole body could sit outside
        // the border (user report 2026-12-17).
        if (this.arenaCloserForm) {
            const arena = this.game.arena.arenaData.values;
            const size = this.physicsData.values.size;
            const pos = this.positionData.values;
            pos.x = Math.max(arena.leftX + size, Math.min(arena.rightX - size, pos.x));
            pos.y = Math.max(arena.topY + size, Math.min(arena.bottomY - size, pos.y));
        }

        // If we're currently in a deletion animation
        if (this.deletionAnimation) return;

        if (this.inputs.deleted) {
            if (this.cameraEntity.cameraData.values.level <= 5) return this.destroy();
            this.lastDamageTick = tick;
            this.healthData.health -= 2 + this.healthData.values.maxHealth / 500;

            if (this.isInvulnerable) this.setInvulnerability(false);

            if (this.styleData.values.flags & StyleFlags.isFlashing) {
                this.styleData.flags ^= StyleFlags.isFlashing;
                this.damageReduction = 1.0;
            }
            return;
            // return this.destroy();
        }

        if (this.definition.flags.zoomAbility && (this.inputs.flags & InputFlags.rightclick)) {
            if (!(this.cameraEntity.cameraData.values.flags & CameraFlags.usesCameraCoords)) {
                const angle = Math.atan2(this.inputs.mouse.y - this.positionData.values.y, this.inputs.mouse.x - this.positionData.values.x)
                this.cameraEntity.cameraData.cameraX = Math.cos(angle) * 1500 + this.positionData.values.x;
                this.cameraEntity.cameraData.cameraY = Math.sin(angle) * 1500 + this.positionData.values.y;
                this.cameraEntity.cameraData.flags |= CameraFlags.usesCameraCoords;
            }
        } else if (this.cameraEntity.cameraData.values.flags & CameraFlags.usesCameraCoords) this.cameraEntity.cameraData.flags ^= CameraFlags.usesCameraCoords;

        if (this.definition.flags.invisibility) {
            if (this.inputs.flags & InputFlags.leftclick) this.styleData.opacity += this.definition.visibilityRateShooting;

            if (this.inputs.flags & (InputFlags.up | InputFlags.down | InputFlags.left | InputFlags.right) || this.inputs.movement.x || this.inputs.movement.y) this.styleData.opacity += this.definition.visibilityRateMoving;

            this.styleData.opacity -= this.definition.invisibilityRate;

            this.styleData.opacity = util.constrain(this.styleData.values.opacity, 0, 1);
        }

        if ((this.styleData.values.flags & StyleFlags.isFlashing) && (this.game.tick >= this.cameraEntity.cameraData.values.spawnTick + 374 || this.inputs.attemptingShot() || this.inputs.movement.magnitude > 0)) {
            this.styleData.flags ^= StyleFlags.isFlashing;
            // Dont worry about invulnerability here - not gonna be invulnerable while flashing ever (see setInvulnerability)
            this.damageReduction = 1.0;
        }

        if (this.definition.sides === 2) {
            this.physicsData.width = this.physicsData.size * (this.definition.widthRatio ?? 1);
            if (this.definition.flags.displayAsTrapezoid === true) this.physicsData.flags |= PhysicsFlags.isTrapezoid;
        } else if (this.definition.flags.displayAsStar === true) this.styleData.flags |= StyleFlags.isStar;

        this.velocity.add({
            x: this.inputs.movement.x * this.cameraEntity.cameraData.values.movementSpeed,
            y: this.inputs.movement.y * this.cameraEntity.cameraData.values.movementSpeed
        });

        this.inputs.movement.set({
            x: 0,
            y: 0
        });
    }
}
