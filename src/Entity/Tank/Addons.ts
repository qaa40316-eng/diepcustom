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

import GameServer from "../../Game";
import ObjectEntity from "../Object";
import AutoTurret, { createDecadeTurret } from "./AutoTurret";

import { Color, PositionFlags, PhysicsFlags, StyleFlags } from "../../Const/Enums";
import { BarrelBase } from "./TankBody";
import { addonId, BarrelDefinition } from "../../Const/TankDefinitions";
import { AI, AIState, Inputs } from "../AI";
import LivingEntity from "../Live";
import { normalizeAngle, PI2 } from "../../util";
import { CameraEntity } from "../../Native/Camera";

/**
 * Abstract class to represent an addon in game.
 * 
 * Addons are entities added on to a tank during its creation. There are two types:
 * pre addons, and post addons. Pre addons are built before the barrels are built - for example
 * a dominator's base is a pre addon. A post addon is an addon built after the barrels are
 * built - for example the pronounciation of Ranger's barrel is a post addon.
 * 
 * Read [addons.md on diepindepth](https://github.com/ABCxFF/diepindepth/blob/main/extras/addons.md) 
 * for more details and examples.
 */
export class Addon {
    /** The current game server */
    protected game: GameServer;
    /** Helps the class determine size ratio as well as who is the owner */
    protected owner: BarrelBase;

    public constructor(owner: BarrelBase) {
        this.owner = owner;
        this.game = owner.game;
    }

    /**
     * `createGuard` method creates a smasher-like guard shape. 
     * Read (addons.md on diepindepth)[https://github.com/ABCxFF/diepindepth/blob/main/extras/addons.md]
     * for more details and examples.
     */
    protected createGuard(sides: number, sizeRatio: number, offsetAngle: number, radiansPerTick: number): GuardObject {
        return new GuardObject(this.game, this.owner, sides, sizeRatio, offsetAngle, radiansPerTick);
    }

    /**
     * `createAutoTurrets` method builds `count` auto turrets around the current
     * tank's body. 
     */
    protected createAutoTurrets(count: number) {
        const rotPerTick = AI.PASSIVE_ROTATION;
        const MAX_ANGLE_RANGE = PI2 / 4; // keep within 90º each side

        const rotator = this.createGuard(1, .1, 0, rotPerTick) as GuardObject & { turrets: AutoTurret[] };
        rotator.turrets = [];

        const ROT_OFFSET = 0.8;

        if (rotator.styleData.values.flags & StyleFlags.isVisible) rotator.styleData.values.flags ^= StyleFlags.isVisible;

        for (let i = 0; i < count; ++i) {
            const base = new AutoTurret(rotator, AutoTurretMiniDefinition);
            base.influencedByOwnerInputs = true;

            const angle = base.ai.inputs.mouse.angle = PI2 * (i / count);
            base.ai.passiveRotation = rotPerTick;
            base.ai.targetFilter = (targetPos) => {
                const pos = base.getWorldPosition();
                const angleToTarget = Math.atan2(targetPos.y - pos.y, targetPos.x - pos.x);
                
                const deltaAngle = normalizeAngle(angleToTarget - ((angle + rotator.positionData.values.angle)));

                return deltaAngle < MAX_ANGLE_RANGE || deltaAngle > (PI2 - MAX_ANGLE_RANGE);
            }

            base.positionData.values.y = this.owner.physicsData.values.size * Math.sin(angle) * ROT_OFFSET;
            base.positionData.values.x = this.owner.physicsData.values.size * Math.cos(angle) * ROT_OFFSET;

            if (base.styleData.values.flags & StyleFlags.showsAboveParent) base.styleData.values.flags ^= StyleFlags.showsAboveParent;
            base.physicsData.values.flags |= PositionFlags.absoluteRotation;

            const tickBase = base.tick;
            base.tick = (tick: number) => {
                if (base.ai.state === AIState.idle) base.positionData.angle = angle + rotator.positionData.values.angle;

                tickBase.call(base, tick);
            }

            rotator.turrets.push(base);
        }

        return rotator;
    }
}

const AutoTurretMiniDefinition: BarrelDefinition = {
    angle: 0,
    offset: 0,
    size: 55,
    width: 42 * 0.7,
    delay: 0.01,
    reload: 1,
    recoil: 0.3,
    isTrapezoid: false,
    trapezoidDirection: 0,
    addon: null,
    bullet: {
        type: "bullet",
        health: 1,
        damage: 0.4,
        speed: 1.2,
        scatterRate: 1,
        lifeLength: 1,
        sizeRatio: 1,
        absorbtionFactor: 1
    }
}

/**
 * A smasher-like guard object.
 * Read (addons.md on diepindepth)[https://github.com/ABCxFF/diepindepth/blob/main/extras/addons.md]
 * for more details and examples.
 */
export class GuardObject extends ObjectEntity implements BarrelBase {
    /***** From BarrelBase *****/
    public inputs: Inputs;
    public cameraEntity: CameraEntity;
    public reloadTime: number;

    /** Helps the class determine size ratio as well as who is the owner */
    protected owner: BarrelBase;
    /** Radians per tick, how many radians the guard will rotate in a tick */
    public radiansPerTick: number;

    public constructor(game: GameServer, owner: BarrelBase, sides: number, scaleFactor: number, offsetAngle: number, radiansPerTick: number) {
        super(game);

        this.owner = owner;
        this.inputs = owner.inputs;
        this.cameraEntity = owner.cameraEntity;
        // It's weird, but it's how it works
        scaleFactor *= Math.SQRT1_2
        this.scaleFactor = scaleFactor;
        this.radiansPerTick = radiansPerTick;

        this.setParent(owner);
        this.relationsData.values.owner = owner;
        this.relationsData.values.team = owner.relationsData.values.team;

        this.styleData.values.color = Color.Border;
        this.positionData.values.flags |= PositionFlags.absoluteRotation;
        this.positionData.values.angle = offsetAngle;
        this.physicsData.values.sides = sides;
        this.reloadTime = owner.reloadTime;
        this.physicsData.values.size = owner.physicsData.values.size * scaleFactor;
    }

    /**
     * Called (if ever) similarly to LivingEntity.onKill
     * Spreads onKill to owner
     */
    public onKill(killedEntity: LivingEntity, weapon: LivingEntity) {
        if (!LivingEntity.isLive(this.owner)) return;
        this.owner.onKill(killedEntity, weapon);
    }

    public tick(tick: number): void {
        this.reloadTime = this.owner.reloadTime;
        // Keep the guard on the owner's current team. Auto 2/3/5/7
        // turrets hang off a guard rotator and sync their team from it,
        // so a stale guard team (set only at construction, before the
        // tank is assigned its practice/team-mode team) made those
        // turrets aim at and damage teammates.
        this.relationsData.values.team = this.owner.relationsData.values.team;
        this.positionData.angle += this.radiansPerTick;
        // It won't ever do any collisions, so no need to tick the object
        // super.tick(tick);
    }
}

/** Spikes addon. */
class SpikeAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(3, 1.3, 0, 0.17);
        this.createGuard(3, 1.3, Math.PI / 3, 0.17);
        this.createGuard(3, 1.3, Math.PI / 6, 0.17);
        this.createGuard(3, 1.3, Math.PI / 2, 0.17);
    }
}

/** Dominator's Base addon. */
class DomBaseAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(6, 1.24, 0, 0);
    }
}

/** Smasher addon. */
class SmasherAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(6, 1.15, 0, .1);
    }
}

/** Landmine addon. */
class LandmineAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(6, 1.15, 0, .1);
        this.createGuard(6, 1.15, 0, .05);
    }
}

/** The thing underneath Rocketeer and Twister addon. */
class LauncherAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        const launcher = new ObjectEntity(this.game);
        const sizeRatio = 65.5 * Math.SQRT2 / 50;
        const widthRatio = 33.6 / 50;
        const size = this.owner.physicsData.values.size;

        launcher.setParent(this.owner);
        launcher.relationsData.values.owner = this.owner;
        launcher.relationsData.values.team = this.owner.relationsData.values.team;

        launcher.physicsData.values.size = sizeRatio * size;
        launcher.physicsData.values.width = widthRatio * size;
        launcher.positionData.values.x = launcher.physicsData.values.size / 2;

        launcher.styleData.values.color = Color.Barrel;
        launcher.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
        launcher.physicsData.values.sides = 2;
    }
}

/** Centered Auto Turret addon. */
class AutoTurretAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        new AutoTurret(owner);
    }
}

/** Decade's central Triple Shot turret (boss + playable Sandbox Decade). */
class DecadeTurretAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        createDecadeTurret(owner);
    }
}

/** Smasher + Centered Auto Turret addon. */
class AutoSmasherAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(6, 1.15, 0, .1);
        const turret = new AutoTurret(owner);
        // Like Auto 3/5: holding left click aims/fires the turret toward the
        // mouse, holding right click aims/fires it away from the mouse.
        // Releasing the mouse returns it to automatic targeting.
        turret.influencedByOwnerInputs = true;
    }
}

/** 5 Auto Turrets */
class Auto5Addon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createAutoTurrets(5);
    }
}

/** 3 Auto Turrets */
class Auto3Addon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createAutoTurrets(3);
    }
}

/** The thing above ranger's barrel. */
class PronouncedAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        const pronounce = new ObjectEntity(this.game);
        const sizeRatio = 50 / 50;
        const widthRatio = 42 / 50;
        const offsetRatio = 40 / 50;
        const size = this.owner.physicsData.values.size;

        pronounce.setParent(this.owner);
        pronounce.relationsData.values.owner = this.owner;
        pronounce.relationsData.values.team = this.owner.relationsData.values.team

        pronounce.physicsData.values.size = sizeRatio * size;
        pronounce.physicsData.values.width = widthRatio * size;
        pronounce.positionData.values.x = offsetRatio * size;
        pronounce.positionData.values.angle = Math.PI;

        pronounce.styleData.values.color = Color.Barrel;
        pronounce.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
        pronounce.physicsData.values.sides = 2;
    }
}

/** The thing above Gunner + Destroyer Dominator's barrel. */
class PronouncedDomAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        const pronounce = new ObjectEntity(this.game);
        const sizeRatio = 22 / 50;
        const widthRatio = 35 / 50;
        const offsetRatio = 50 / 50;
        const size = this.owner.physicsData.values.size;

        pronounce.setParent(this.owner);
        pronounce.relationsData.values.owner = this.owner;
        pronounce.relationsData.values.team = this.owner.relationsData.values.team

        pronounce.physicsData.values.size = sizeRatio * size;
        pronounce.physicsData.values.width = widthRatio * size;
        pronounce.positionData.values.x = offsetRatio * size;
        pronounce.positionData.values.angle = Math.PI;
        
        pronounce.styleData.values.color = Color.Barrel;
        pronounce.physicsData.values.flags |= PhysicsFlags.isTrapezoid;
        pronounce.physicsData.values.sides = 2;
    }
}
/** Weird spike addon. Based on the arrasio Original. */
class WeirdSpikeAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(3, 1.5, 0, 0.17);
        this.createGuard(3, 1.5, 0, -0.16);
    }
}
/** 2 Auto Turrets */
class Auto2Addon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createAutoTurrets(2);
    }
}
/** Auto 5 ring + centered Auto Turret (Auto 6). */
class Auto6Addon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createAutoTurrets(5);
        const center = new AutoTurret(owner);
        // Center barrel under its socket circle, not a long bar
        // drawn over the circle.
        center.turret.styleData.zIndex -= 2;
    }
}

/** 7 Auto Turrets */
class Auto7Addon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createAutoTurrets(7);
    }
}

/** Centered Auto Rocket addon. */
class AutoRocketAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        const base = new AutoTurret(owner, {
            angle: 0,
            offset: 0,
            size: 40,
            width: 26.25,
            delay: 0,
            reload: 2,
            recoil: 0.75,
            isTrapezoid: true,
            trapezoidDirection: 3.141592653589793,
            addon: null,
            bullet: {
                type: "rocket",
                sizeRatio: 1,
                health: 2.5,
                damage: 0.5,
                speed: 0.3,
                scatterRate: 1,
                lifeLength: 0.75,
                absorbtionFactor: 0.1
            }
        });

        new LauncherAddon(base);

        base.turret.styleData.zIndex += 2;
    }
}
/** SPIESK addon. */
class SpieskAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);

        this.createGuard(4, 1.3, 0, 0.17);
        this.createGuard(4, 1.3, Math.PI / 6, 0.17);
        this.createGuard(4, 1.3, 2 * Math.PI / 6, 0.17);
    }
}

/** Blender addon: 3 grey squares behind body, border on the outer contour only. */
class BlenderAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);
        // GuardObject multiplies scale by SQRT1_2, so 1.414 would give
        // squares whose diameter matches the body; 1.273 (= 1.414 * 0.9)
        // makes them slightly smaller (90% of body diameter). Angles from
        // Blender.svg/pack; spin 0.25 rad/tick (faster than Spike's 0.17).
        // No border at all (borderWidth 0), single layer.
        const angles = [2.5, 3.5471975803375244, 4.59439516067505];
        for (const angle of angles)
            this.createGuard(4, 1.273, angle, 0.25).styleData.borderWidth = 0;
    }
}

/** Cyclone addon: grey square at the exact center of the body, its
 * edges rotating with the barrel aim direction. */
class CycloneSquareAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);
        // Cyclone.svg center grey square side 28.2 on body radius 50,
        // shrunk to 0.8x per user tweak (circumradius ~15.9).
        // GuardObject multiplies scale by SQRT1_2, so 0.4512 gives
        // size = owner * 0.319.
        const square = this.createGuard(4, 0.4512, Math.PI / 2, 0);
        square.styleData.values.color = Color.Barrel; // grey
        square.styleData.values.flags |= StyleFlags.showsAboveParent;
        // Instant follow, no lag: GuardObject sets absoluteRotation, which
        // made the square a world-angle entity updated from server packets
        // (25 tps + client interpolation), while the own tank's barrel aim
        // is client-predicted from the mouse - so the square visibly
        // trailed the barrel. Clear absoluteRotation and keep a constant
        // relative angle (+45 degrees from flat-edge, like the icon) so
        // the client rotates the square with the parent tank in the same
        // frame as the barrel, exactly like barrels themselves.
        square.positionData.values.flags &= ~PositionFlags.absoluteRotation;
        const ownerRef = owner;
        // Follow the body's opacity: invisibility (Ambusher) only changes
        // TankBody.styleData.opacity, and this square is a separate child
        // entity (showsAboveParent), so the client does not fade it with
        // the body - it stayed fully visible while the tank was invisible.
        // Sync every tick via the setter so the change is marked dirty and
        // sent in update packets; Camera also stops sending the square to
        // other players once its opacity reaches 0, like the body.
        // Cyclone/Tenk bodies stay at opacity 1, so they are unaffected.
        square.styleData.values.opacity = ownerRef.styleData.values.opacity;
        square.tick = () => {
            square.reloadTime = ownerRef.reloadTime;
            if (!square.deletionAnimation)
                square.styleData.opacity = ownerRef.styleData.values.opacity;
        };
    }
}

/** Rotated octagon body (Automator / Resurrector / Battalion, the
 * Factory / Necromancer / Overlord 60-level upgrades): the pack body is sides 8 with
 * angle 0.3927 (22.5 degrees), which the conversion dropped, so the
 * octagon sat vertex-forward. A regular octagon rotated 45 degrees
 * maps onto itself; the visible edge/vertex swap is the pack's
 * 22.5-degree offset. The tank definition body is a circle
 * (sides 1, baseSizeOverride 39.81 = pack 44.23 shrunk 0.9x per
 * user request; barrel size is level-scaled only, so barrels stay
 * the same absolute size while body + octagon shrink) and this
 * addon draws the
 * octagon over it at relative angle +22.5 degrees, instant-following
 * the aim like barrels (no absoluteRotation lag, same as the
 * Cyclone square). Circumradius = body size / cos(22.5deg) so the
 * octagon's apothem equals the body radius and fully covers the
 * circle underneath; GuardObject multiplies scale by SQRT1_2, so
 * 1.531 gives size = owner * 1.082. Color/opacity sync with the
 * body every tick via setters (team color, death fade). */
class RotatedOctagonAddon extends Addon {
    public constructor(owner: BarrelBase) {
        super(owner);
        const octagon = this.createGuard(8, 1.531, Math.PI / 8, 0);
        octagon.styleData.values.color = owner.styleData.values.color;
        octagon.styleData.values.flags |= StyleFlags.showsAboveParent;
        octagon.positionData.values.flags &= ~PositionFlags.absoluteRotation;
        const ownerRef = owner;
        octagon.styleData.values.opacity = ownerRef.styleData.values.opacity;
        octagon.tick = () => {
            octagon.reloadTime = ownerRef.reloadTime;
            if (!octagon.deletionAnimation) {
                octagon.styleData.color = ownerRef.styleData.values.color;
                octagon.styleData.opacity = ownerRef.styleData.values.opacity;
            }
        };
    }
}

/**
 * All addons in the game by their ID.
 */
export const AddonById: Record<addonId, typeof Addon | null> = {
    spike: SpikeAddon,
    dombase: DomBaseAddon,
    launcher: LauncherAddon,
    dompronounced: PronouncedDomAddon,
    auto5: Auto5Addon,
    auto3: Auto3Addon,
    autosmasher: AutoSmasherAddon,
    pronounced: PronouncedAddon,
    smasher: SmasherAddon,
    landmine: LandmineAddon,
    autoturret: AutoTurretAddon,
    decadeturret: DecadeTurretAddon,
    // not part of diep
    weirdspike: WeirdSpikeAddon,
    auto7: Auto7Addon,
    auto6: Auto6Addon,
    auto2: Auto2Addon,
    autorocket: AutoRocketAddon,
    spiesk: SpieskAddon,
    blender: BlenderAddon,
    cyclonesquare: CycloneSquareAddon,
    rotatedoctagon: RotatedOctagonAddon,
}

/**
 * Christmas candy-swirl skin as server child entities.
 *
 * Why not client canvas: cloud debug (2026-12-17) proved the round
 * tank body never reaches the main canvas as a fill or a drawImage
 * candidate (sprite accept=0, drawImage forms only buttons/text/
 * fullscreen, fills show the dark-cyan border arc #0085a8 pts=0 r=1
 * and no tank-blue fill; alpha/aspect skips dominate). Polygon addon
 * bodies (octagon/Decade) DID get client candy because they are
 * separate entities filled live. So the swirl is built the same way
 * the octagon body is: real child entities the WASM client renders
 * natively. Each disc is christmasOnly -- Camera only sends them to
 * viewers whose seasonal setting is Christmas, so the per-client
 * scope of the setting is preserved and other players see nothing.
 * Cost: 97 non-physical children per tank/boss (no collisions),
 * packets only to Christmas viewers.
 * Variants (user spec, random per tank): white only, white+red,
 * white+green, alternating EVERY disc so the saturated colour is
 * half the spiral. White is Color.Box, which the client palette
 * override recolours to true white for Christmas viewers (stock
 * 0xBBBBBB grey discs at the old 0.20R radius overlapped into a
 * solid grey wash that hid both body and swirl -- the reported
 * "tank grey, no candy"). Discs are now 0.115R (0.09R white-only)
 * on a 2-turn spiral: radial arm spacing 0.37R leaves a clear
 * body-colour gap between arms, so the spiral reads as a swirl
 * instead of a covering disc blanket.
 */
let candyVariantCounter = Math.floor(Math.random() * 3);
export function createCandySwirl(owner: BarrelBase) {
    const variant = candyVariantCounter++ % 3;
    // Lollipop pinwheel (user reference 2026-12-17): full-coverage
    // curved blades from center to edge, NOT dots on the body.
    // Base = white disc covering the body; blades = 6 curved arms
    // built from overlapping rectangle segments (sides=2) along a
    // twisted radial path. Variant 0 blades use the body colour
    // (white + body), 1 white+red, 2 white+green.
    const bladeColor = variant === 0 ? owner.styleData.values.color
        : variant === 1 ? Color.TeamRed
        : Color.TeamGreen;
    const R = owner.physicsData.values.size;
    let layer = 0;
    const makeChild = (sides: number, size: number, width: number,
        x: number, y: number, angle: number, color: Color, borderWidth: number) => {
        const child = new ObjectEntity(owner.game);
        child.setParent(owner);
        child.relationsData.values.owner = owner;
        child.relationsData.values.team = owner.relationsData.values.team;
        child.christmasOnly = true;
        child.physicsData.values.sides = sides;
        child.physicsData.values.size = size;
        child.physicsData.values.width = width;
        child.positionData.values.x = x;
        child.positionData.values.y = y;
        child.positionData.values.angle = angle;
        child.styleData.color = color;
        child.styleData.borderWidth = borderWidth;
        child.styleData.values.flags |= StyleFlags.isVisible | StyleFlags.showsAboveParent;
        child.styleData.opacity = owner.styleData.values.opacity;
        const ownerRef = owner;
        const myLayer = layer++;
        child.tick = () => {
            if (child.deletionAnimation) return;
            child.styleData.opacity = ownerRef.styleData.values.opacity;
            if (child.styleData.values.zIndex <= ownerRef.styleData.values.zIndex)
                child.styleData.zIndex = ownerRef.styleData.values.zIndex + 1 + myLayer;
        };
        return child;
    };
    // White base disc (Color.Box recoloured true white for Christmas
    // viewers by the client palette override).
    makeChild(1, R * 0.99, R * 0.99, 0, 0, 0, Color.Box, Math.max(1, R * 0.05));
    const blades = 6;
    const segs = 16;
    const twist = 1.6;
    const tScale = 0.92;
    for (let b = 0; b < blades; b++) {
        const a0 = (2 * Math.PI * b) / blades;
        for (let s = 0; s < segs; s++) {
            const t0 = (s / segs) * tScale;
            const t1 = ((s + 1) / segs) * tScale;
            const tm = (t0 + t1) / 2;
            const a = a0 + twist * (tm / tScale);
            const length = (t1 - t0) * R * 2.6;
            const width = Math.max(0.14 * R, tm * R * (Math.PI / blades) * 0.8);
            const tilt = Math.atan2(twist * (tm / tScale), 1);
            makeChild(2, length, width,
                Math.cos(a) * tm * R, Math.sin(a) * tm * R,
                a + tilt * 0.35, bladeColor, 0);
        }
    }
}
