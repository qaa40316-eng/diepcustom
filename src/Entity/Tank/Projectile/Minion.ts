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

    /** The minion's barrel */
    private minionBarrel: Barrel;
    /** Variant tank barrels (Decade minions), empty for factory minions. */
    private variantBarrels: Barrel[] = [];
    private variantAddon: Addon | null = null;
    /** Tank definition ID of the variant, if any. */
    public variantTankId: number | null = null;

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
            // Decade minion: a real lvl 1-30 tank class, green, autonomous AI.
            this.variantTankId = variantTankId!;
            this.styleData.values.color = Color.Shiny;
            this.ai.viewRange = 1400;
            this.reloadTime = 11;
            if (variant.name === "Smasher") this.damagePerTick *= 1.5;
            this.variantBarrels = variant.barrels.map((def) => new Barrel(this, {
                ...def,
                bullet: {
                    ...def.bullet,
                    // 0 stat points here vs a lvl 15-30 tank's points: mild compensation.
                    damage: def.bullet.damage * 1.5,
                    health: def.bullet.health * 1.5,
                    color: Color.Shiny
                }
            }));
            const addonId = variant.postAddon || variant.preAddon;
            const AddonConstructor = addonId ? AddonById[addonId] : null;
            if (AddonConstructor) this.variantAddon = new AddonConstructor(this);
            // Decorative placeholder so tickMixin/typing stay uniform; never fires.
            this.minionBarrel = new Barrel(this, { ...MinionBarrelDefinition, bullet: { ...MinionBarrelDefinition.bullet, count: 0 } });
        } else {
            this.minionBarrel = new Barrel(this, MinionBarrelDefinition);
        }
        this.ai.movementSpeed = this.ai.aimSpeed = this.baseAccel;

        this.arenaMobID = "factoryDrone";
    }

    /** This allows for factory to hook in before the entity moves. */
    protected tickMixin(tick: number) {
        this.reloadTime = this.variantTankId !== null ? 11 : this.tank.reloadTime;

        const usingAI = !this.canControlDrones || !this.tank.inputs.attemptingShot() && !this.tank.inputs.attemptingRepel();
        const inputs = !usingAI ? this.tank.inputs : this.ai.inputs;

        if (usingAI && this.ai.state === AIState.idle) {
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
