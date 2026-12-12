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

import { InputFlags } from "../../../Const/Enums";
import { BarrelDefinition, TankDefinition } from "../../../Const/TankDefinitions";
import { Inputs } from "../../AI";
import { BarrelBase } from "../TankBody";
import { CameraEntity } from "../../../Native/Camera";

/**
 * Small rear cannon that propels the firework forward.
 * Legacy (Firework 2025) values; reload 8t = 8/15 of base reload.
 */
const LegacyPropellerBarrelDefinition: BarrelDefinition = {
    angle: Math.PI,
    offset: 0,
    size: 72,
    width: 24,
    delay: 0,
    reload: 8 / 15,
    recoil: 1.5,
    isTrapezoid: true,
    trapezoidDirection: 0,
    addon: null,
    bullet: {
        type: "bullet",
        health: 0.3,
        damage: 0.6,
        speed: 0.5,
        scatterRate: 1,
        lifeLength: 0.25,
        sizeRatio: 1,
        absorbtionFactor: 1
    }
};

/**
 * Current Firework propeller, from Custom_Pack.diep-pack shell barrel:
 * damage 0.6, penetration 0.3, speed 0.5, reload 0.5, spread 0.2,
 * lifetime 0.6 (-> lifeLength 0.2), recoil 5.6. Geometry kept as tuned.
 */
const PropellerBarrelDefinition: BarrelDefinition = {
    ...LegacyPropellerBarrelDefinition,
    reload: 0.5,
    recoil: 5.6,
    bullet: {
        ...LegacyPropellerBarrelDefinition.bullet,
        scatterRate: 0.2,
        lifeLength: 0.2
    }
};

/**
 * Hidden barrel definitions for the 4 explosion rings (innermost to outermost).
 * count = 0 so they never auto-fire even though the firework holds leftclick
 * for its propeller; fragments are created manually in explode().
 * Fragment speeds: 0.2 / 0.4 / 0.6 / 0.8 x Tank.
 */
const RING_SPEEDS = [0.2, 0.4, 0.6, 0.8];
// Pack fragment penetration: inner rings (speed 0.2/0.4) 0.4, outer (0.6/0.8) 0.6.
const RING_HEALTH = [0.4, 0.4, 0.6, 0.6];
const FragmentBarrelDefinitions: BarrelDefinition[] = RING_SPEEDS.map((_, ring) => ({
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
        type: "bullet" as const,
        health: RING_HEALTH[ring],
        damage: 0.6,
        speed: 1, // ring speed applied via scaleSpeed in explode() so the +30 base does not dilute it
        scatterRate: 0.5,
        lifeLength: 0.16, // pack lifetime 0.48 / 3
        sizeRatio: 0.5,
        absorbtionFactor: 0.25,
        count: 0
    }
}));

/** Spawn radius of each fragment ring. */
const RING_RADII = [30, 60, 90, 120];

/**
 * Firework 2025 (legacy) detonation: a single ring of 18 small bullets
 * evenly spaced in a circle, all travelling outward at the same speed so
 * the ring expands uniformly (per reference screenshot).
 */
const LEGACY_RING_COUNT = 16;
const LEGACY_RING_RADIUS = 90;
const LEGACY_RING_SPEED = 0.5;
const LegacyFragmentBarrelDefinition: BarrelDefinition = {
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
        health: 0.6,
        damage: 0.6,
        speed: 1, // ring speed applied via scaleSpeed in explode()
        scatterRate: 0,
        lifeLength: 0.8,
        sizeRatio: 0.35, // smaller bullets than the current Firework fragments
        absorbtionFactor: 1,
        count: 0
    }
};

/**
 * Represents all firework projectiles in game (latest official version).
 * A hexagon shell with a small rear propeller cannon; on right-click,
 * lifespan end, or being shot down it explodes into 24 fragments:
 * 4 rings of 6, adjacent rings rotated 30 degrees against each other.
 */
export default class Firework extends Bullet implements BarrelBase {
    /** The rear propeller barrel. */
    private propellerBarrel: Barrel;
    /** Hidden barrels used to spawn explosion fragments, one per ring. */
    private fragmentBarrels: Barrel[] = [];

    /** Whether the firework has already exploded. */
    private exploded = false;
    /** Firework 2025 legacy detonation (single ring) instead of 4 rings. */
    private legacy: boolean;

    /** The camera entity (used as team) of the firework. */
    public cameraEntity: CameraEntity;
    /** The reload time of the firework's barrels. */
    public reloadTime = 1;
    /** Inputs: leftclick held so the propeller auto-fires (fragment barrels have count 0). */
    public inputs = new Inputs();

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number, legacy = false) {
        super(barrel, tank, tankDefinition, shootAngle);
        this.legacy = legacy;

        this.physicsData.values.sides = 6; // hexagon shell
        this.scaleFactor = this.physicsData.values.size / 50;
        this.cameraEntity = tank.cameraEntity;
        this.inputs.flags |= InputFlags.leftclick;

        const attach = (definition: BarrelDefinition, hidden: boolean) => {
            const b = new Barrel(this, definition);
            const bScale = b.scale.bind(b);
            b.scale = (value: number) => {
                bScale(value);
                if (!this.deletionAnimation) b.physicsData.width = b.definition.width;
            };
            b.styleData.values.color = this.styleData.values.color;
            if (hidden) b.styleData.opacity = 0;
            return b;
        };

        this.propellerBarrel = attach(legacy ? LegacyPropellerBarrelDefinition : PropellerBarrelDefinition, false);
        this.fragmentBarrels = legacy
            ? [attach(LegacyFragmentBarrelDefinition, true)]
            : FragmentBarrelDefinitions.map(def => attach(def, true));

        this.scale(1); // Update barrels
    }

    /** Explodes into 24 fragments: 4 rings of 6, alternating orientation. Only happens once. */
    private explode() {
        if (this.exploded) return;
        this.exploded = true;

        const { x, y } = this.getWorldPosition();

        if (this.legacy) {
            // Firework 2025: single ring of 18 small bullets in a circle.
            for (let i = 0; i < LEGACY_RING_COUNT; i++) {
                const angle = (i / LEGACY_RING_COUNT) * Math.PI * 2;
                const bullet = new Bullet(this.fragmentBarrels[0], this, this.tankDefinition, angle);
                bullet.scaleSpeed(LEGACY_RING_SPEED);
                bullet.positionData.values.x = x + Math.cos(angle) * LEGACY_RING_RADIUS;
                bullet.positionData.values.y = y + Math.sin(angle) * LEGACY_RING_RADIUS;
            }
            return;
        }

        for (let ring = 0; ring < 4; ring++) {
            const angleOffset = (ring % 2) * (Math.PI / 6); // adjacent rings offset by 30 degrees
            for (let i = 0; i < 6; i++) {
                const angle = angleOffset + (i / 6) * Math.PI * 2;
                const bullet = new Bullet(this.fragmentBarrels[ring], this, this.tankDefinition, angle);
                bullet.scaleSpeed(RING_SPEEDS[ring]);
                bullet.positionData.values.x = x + Math.cos(angle) * RING_RADII[ring];
                bullet.positionData.values.y = y + Math.sin(angle) * RING_RADII[ring];
            }
        }
    }

    /** Extends LivingEntity.destroy - explodes on death (lifespan end or shot down). */
    public destroy(animate=true) {
        if (animate) this.explode();
        super.destroy(animate);
    }

    public tick(tick: number) {
        this.reloadTime = this.tank.reloadTime;
        this.propellerBarrel.calculateStatData();
        for (const b of this.fragmentBarrels) b.calculateStatData();

        // Right-click detonates the firework early.
        if (!this.deletionAnimation && tick > this.spawnTick && this.tank.inputs.attemptingRepel()) {
            this.destroy(true);
            return;
        }

        super.tick(tick);
    }
}
