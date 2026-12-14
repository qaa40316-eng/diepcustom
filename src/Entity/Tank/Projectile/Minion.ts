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

import Barrel from "../Barrel";
import Drone from "./Drone";

import { InputFlags, PhysicsFlags } from "../../../Const/Enums";
import TankDefinitions, { BarrelDefinition, TankDefinition } from "../../../Const/TankDefinitions";
import { Addon, AddonById } from "../Addons";
import { Color } from "../../../Const/Enums";
import { AIState, Inputs } from "../../AI";
import { BarrelBase } from "../TankBody";
import { CameraEntity } from "../../../Native/Camera";

/**
 * Barrel definition for the factory minion's barrel.
 */
 const MinionBarrelDefinition: BarrelDefinition = {
    angle: 0,
    offset: 0,
    size: 85,
    width: 50.4,
    delay: 0,
    reload: 1,
    recoil: 1,
    isTrapezoid: false,
    trapezoidDirection: 0,
    addon: null,
    bullet: {
        type: "bullet",
        health: 0.4,
        damage: 0.4,
        speed: 0.8,
        scatterRate: 1,
        lifeLength: 1,
        sizeRatio: 1,
        absorbtionFactor: 1
    }
};

/**
 * The drone class represents the minion (projectile) entity in diep.
 */
export default class Minion extends Drone implements BarrelBase {
    /** Size of the focus the minions orbit. */
    public static FOCUS_RADIUS = 800 ** 2;

    /** The minion's barrel (factory minions only; variants use their tank barrels) */
    private minionBarrel: Barrel | null = null;
    /** Variant tank barrels (Decade minions), empty for factory minions. */
    private variantBarrels: Barrel[] = [];
    private variantAddon: Addon | null = null;
    /** Tank definition ID of the variant, if any. */
    public variantTankId: number | null = null;
    /** Decade Smasher variant: rams its target instead of orbiting it. */
    private isSmasherVariant = false;
    /** Tier body radius for variant minions (0 = factory minion). */
    private variantBodySize = 0;

    /** The camera entity (used as team) of the minion. */
    public cameraEntity: CameraEntity;
    /** The reload time of the minion's barrel. */
    public reloadTime = 1;
    /** The inputs for when to shoot or not. */
    public inputs = new Inputs();

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, variantTankId?: number) {
        super(barrel, tank, tankDefinition, shootAngle);

        const bulletDefinition = barrel.definition.bullet;

        this.inputs = this.ai.inputs;
        this.ai.viewRange = 900;
        this.usePosAngle = false;

        this.physicsData.values.sides = 1;
        this.physicsData.values.size *= 1.2;
        this.scaleFactor = this.physicsData.values.size / 50;
        
        if (this.physicsData.values.flags & PhysicsFlags.noOwnTeamCollision) this.physicsData.values.flags ^= PhysicsFlags.noOwnTeamCollision;
        if (this.physicsData.values.flags & PhysicsFlags.canEscapeArena) this.physicsData.values.flags ^= PhysicsFlags.canEscapeArena;

        this.physicsData.values.flags |= PhysicsFlags.onlySameOwnerCollision;

        this.cameraEntity = tank.cameraEntity;

        const variant = variantTankId !== undefined ? TankDefinitions[variantTankId] : null;
        if (variant) {
            // Decade minion: a real lvl 15/30 tank class (Twin/Sniper/Machine
            // Gun/Flank Guard at 15, Tri-Angle/Destroyer/Overseer/Smasher at
            // 30), green, autonomous AI. Body size is set by tier below,
            // NOT the factory-minion bullet fields:
            // the spawner bullet's compensated health/damage would otherwise
            // give ~13 HP and ~29 body damage. Bullet health keeps a mild
            // x1.5 for the missing stat points; bullet damage is set
            // explicitly per class vs Basic Tank = 100% (damage 1.0,
            // damagePerTick 7 at 0 pts, same formula here):
            // Destroyer 600% single shell (reload x4 = 25% rate),
            // Overseer 150% per drone (2 spawners x4 = 8), Sniper 115%,
            // Flank Guard 100% front/rear, Tri-Angle 100% main / 20% rear,
            // Machine Gun 75% at reload x0.5, Twin 65% dual alternating,
            // Smasher no barrel, collision only (body damage 12).
            this.variantTankId = variantTankId!;
            this.styleData.values.color = Color.Shiny;
            this.ai.viewRange = 1400;
            this.reloadTime = 11;
            const level = variant.levelRequirement || 15;
            // Tier size, deliberately NOT the real-tank growth formula
            // (50*1.01^(lvl-1) = 57.5 at 15 vs 66.8 at 30): the user
            // reported every minion fixed at 30-level size in game
            // (2026-12-14). Keep the
            // 30-level classes at their true 66.8 and shrink the
            // 15-level classes to 45 (scaleFactor 0.9), a ~1.48x
            // diameter gap that is obvious at a glance. Barrels and
            // the Smasher guard are built after this from scaleFactor /
            // owner size, so they shrink proportionally; bullet size
            // follows barrel width the same way. HP follows the tier:
            // 15-level 60 (was 78), 30-level 108 (unchanged).
            // Use the physics/health setters, not values.*, so the
            // dirty flags mark size/health for the update packet
            // (same lesson as the AC name/color sync bugs).
            const isThirty = level >= 30;
            this.variantBodySize = isThirty ? 50 * Math.pow(1.01, 29) : 45;
            this.physicsData.size = this.variantBodySize;
            // Match TankBody, which always sends width = size * widthRatio;
            // the Bullet constructor leaves width at 0, unlike a real tank.
            this.physicsData.width = this.variantBodySize;
            this.scaleFactor = this.physicsData.values.size / 50;
            this.healthData.maxHealth = isThirty
                ? variant.maxHealth + 2 * (level - 1)
                : 60;
            this.healthData.health = this.healthData.values.maxHealth;
            this.damagePerTick = variant.name === "Smasher" ? 12 : 8;
            const variantDamage: Record<string, number[]> = {
                "Destroyer": [6],
                "Overseer": [1.5, 1.5],
                "Sniper": [1.15],
                "Flank Guard": [1, 1],
                "Tri-Angle": [1, 0.2, 0.2],
                "Machine Gun": [0.75],
                "Twin": [0.65, 0.65],
                "Smasher": []
            };
            const damages = variantDamage[variant.name] || [];
            this.variantBarrels = variant.barrels.map((def, i) => new Barrel(this, {
                ...def,
                bullet: {
                    ...def.bullet,
                    damage: damages[i] ?? def.bullet.damage,
                    health: def.bullet.health * 1.5,
                    color: Color.Shiny
                }
            }));
            if (variant.name === "Smasher") {
                // Collision is its only weapon, so it must actually reach
                // the player: charge faster than a lvl 45 tank's terminal
                // velocity (baseAccel 11.2 < ~13.2 would never catch a
                // fleeing player; x1.75 = 19.6, capped so a sandbox
                // Decade's Bullet Speed points can't make it absurd),
                // lead the target, and shrug off knockback instead of
                // bouncing away after the first hit.
                this.isSmasherVariant = true;
                this.baseAccel = Math.min(this.baseAccel * 1.75, 22);
                this.ai.doAimPrediction = true;
                this.physicsData.values.absorbtionFactor *= 0.4;
            }
            const addonId = variant.postAddon || variant.preAddon;
            const AddonConstructor = addonId ? AddonById[addonId] : null;
            if (AddonConstructor) this.variantAddon = new AddonConstructor(this);
            // NO factory placeholder barrel here: the old count:0 barrel was
            // still rendered (85x50.4, wider than every variant barrel and
            // created last, so on top), which is why every variant looked
            // like a plain factory minion with a single wide front barrel.
        } else {
            this.minionBarrel = new Barrel(this, MinionBarrelDefinition);
        }
        this.ai.movementSpeed = this.ai.aimSpeed = this.baseAccel;

        this.arenaMobID = "factoryDrone";
    }

    /** This allows for factory to hook in before the entity moves. */
    protected tickMixin(tick: number) {
        // Re-assert the tier size every tick. The setters no-op when the
        // value is unchanged (no packet spam), but if anything ever
        // resets size/width after creation, the dirty flag makes the
        // next update packet carry the correction to the client.
        if (this.variantBodySize > 0 && !this.deletionAnimation) {
            this.physicsData.size = this.variantBodySize;
            this.physicsData.width = this.variantBodySize;
        }
        this.reloadTime = this.variantTankId !== null ? 11 : this.tank.reloadTime;

        const usingAI = !this.canControlDrones || !this.tank.inputs.attemptingShot() && !this.tank.inputs.attemptingRepel();
        const inputs = !usingAI ? this.tank.inputs : this.ai.inputs;

        if (usingAI && this.ai.state === AIState.idle) {
            this.movementAngle = this.positionData.values.angle;
        } else if (this.isSmasherVariant) {
            // Ram: head straight at the target (position angle already
            // aims at the AI's predicted target position, or at the
            // controlling player's cursor; right-click repel flips it).
            // The orbit/flee logic below keeps gun minions at firing
            // range, which left the Smasher circling ~300-800 units out
            // and backing away up close, never landing a hit.
            this.inputs.flags |= InputFlags.leftclick;
            this.movementAngle = this.positionData.values.angle;
        } else {
            this.inputs.flags |= InputFlags.leftclick;

            const dist = inputs.mouse.distanceToSQ(this.positionData.values);

            if (dist < Minion.FOCUS_RADIUS / 7) {
                this.movementAngle = this.positionData.values.angle + Math.PI;
            } else if (dist < Minion.FOCUS_RADIUS) {
                this.movementAngle = this.positionData.values.angle + Math.PI / 2;
            } else this.movementAngle = this.positionData.values.angle;
        }

        super.tickMixin(tick);
    }
}
