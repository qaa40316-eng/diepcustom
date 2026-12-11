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
import Bullet from "./Bullet";

import { BarrelDefinition, TankDefinition } from "../../../Const/TankDefinitions";
import { Inputs } from "../../AI";
import { BarrelBase } from "../TankBody";
import { CameraEntity } from "../../../Native/Camera";

/**
 * Hidden barrel definition used to spawn the firework's explosion bullets.
 * It never shoots on its own (the firework's inputs never hold leftclick);
 * explosion bullets are created manually in explode().
 */
const FireworkBarrelDefinition: BarrelDefinition = {
    angle: 0,
    offset: 0,
    size: 60,
    width: 42,
    delay: 0,
    reload: 1,
    recoil: 0,
    isTrapezoid: false,
    trapezoidDirection: 0,
    addon: null,
    bullet: {
        type: "bullet",
        health: 0.5,
        damage: 0.5,
        speed: 1,
        scatterRate: 1,
        lifeLength: 0.5,
        sizeRatio: 0.5,
        absorbtionFactor: 1
    }
};

/**
 * Represents all firework missiles in game.
 * Explodes into 16 small bullets when its lifespan ends, when it is
 * shot down, or when the player right-clicks (attemptingRepel).
 */
export default class Firework extends Bullet implements BarrelBase {
    /** The hidden barrel used to spawn explosion bullets. */
    private fireworkBarrel: Barrel;

    /** Whether the firework has already exploded. */
    private exploded = false;

    /** The camera entity (used as team) of the firework. */
    public cameraEntity: CameraEntity;
    /** The reload time of the firework's barrel. */
    public reloadTime = 1;
    /** The inputs of the firework. Never holds leftclick, so the hidden barrel never auto-fires. */
    public inputs = new Inputs();

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number) {
        super(barrel, tank, tankDefinition, shootAngle);

        this.scaleFactor = this.physicsData.values.size / 50;

        this.cameraEntity = tank.cameraEntity;

        const fireworkBarrel = new Barrel(this, FireworkBarrelDefinition);
        const fireworkScale = fireworkBarrel.scale.bind(fireworkBarrel);
        fireworkBarrel.scale = (value: number) => {
            fireworkScale(value);
            if (!this.deletionAnimation) fireworkBarrel.physicsData.width = fireworkBarrel.definition.width;
        };
        fireworkBarrel.styleData.values.color = this.styleData.values.color;
        fireworkBarrel.styleData.opacity = 0; // hidden barrel
        this.fireworkBarrel = fireworkBarrel;

        this.scale(1); // Update barrels
    }

    /** Explodes into 16 small bullets scattered evenly in all directions. Only happens once. */
    private explode() {
        if (this.exploded) return;
        this.exploded = true;

        const { x, y } = this.getWorldPosition();

        for (let i = 0; i < 16; i++) {
            const angle = (i / 16) * Math.PI * 2;
            const bullet = new Bullet(this.fireworkBarrel, this, this.tankDefinition, angle);
            bullet.positionData.values.x = x;
            bullet.positionData.values.y = y;
        }
    }

    /** Extends LivingEntity.destroy - explodes on death (lifespan end or shot down). */
    public destroy(animate=true) {
        if (animate) this.explode();
        super.destroy(animate);
    }

    public tick(tick: number) {
        this.reloadTime = this.tank.reloadTime;
        this.fireworkBarrel.calculateStatData();

        // Right-click detonates the firework early.
        if (!this.deletionAnimation && tick > this.spawnTick && this.tank.inputs.attemptingRepel()) {
            this.destroy(true);
            return;
        }

        super.tick(tick);
    }
}
