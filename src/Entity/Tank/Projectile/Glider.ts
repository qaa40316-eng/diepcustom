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
 * Barrel definition for the glider missile's rear barrels.
 */
const GliderBarrelDefinition: BarrelDefinition = {
    angle: Math.PI - 0.305,
    offset: 0,
    size: 65,
    width: 22.5,
    delay: 0,
    reload: 0.73,
    recoil: 0,
    isTrapezoid: false,
    trapezoidDirection: 0,
    addon: null,
    bullet: {
        type: "bullet",
        health: 0.6,
        damage: 0.6,
        speed: 0.5,
        scatterRate: 1,
        lifeLength: 0.4,
        sizeRatio: 1,
        absorbtionFactor: 1
    }
};

/**
 * Represents all glider missiles in game.
 * Unlike the skimmer, the missile does not rotate; its two rear
 * barrels sit at PI +/- 35 degrees and fire small bullets backwards.
 */
export default class Glider extends Bullet implements BarrelBase {
    /** The glider's barrels */
    private gliderBarrels: Barrel[];

    /** The camera entity (used as team) of the glider. */
    public cameraEntity: CameraEntity;

    /** The reload time of the glider's barrels. */
    public reloadTime = 15;

    /** The inputs for when to shoot or not. (glider) */
    public inputs: Inputs;

    public constructor(barrel: Barrel, tank: BarrelBase, tankDefinition: TankDefinition | null, shootAngle: number) {
        super(barrel, tank, tankDefinition, shootAngle);

        this.scaleFactor = this.physicsData.values.size / 50;

        this.cameraEntity = tank.cameraEntity;

        const gliderBarrels: Barrel[] = this.gliderBarrels = [];

        const definitions = [
            GliderBarrelDefinition,
            { ...GliderBarrelDefinition, angle: Math.PI + 0.305 }
        ];

        for (const definition of definitions) {
            const rearBarrel = new Barrel(this, definition);
            const rearScale = rearBarrel.scale.bind(rearBarrel);
            rearBarrel.scale = (value: number) => {
                rearScale(value);
                if (!this.deletionAnimation) rearBarrel.physicsData.width = rearBarrel.definition.width;
            };

            rearBarrel.styleData.values.color = this.styleData.values.color;
            gliderBarrels.push(rearBarrel);
        }

        this.inputs = new Inputs();
        this.inputs.flags |= InputFlags.leftclick;

        this.scale(1); // Updates barrels
    }

    public get sizeFactor() {
        return this.physicsData.values.size / 50;
    }

    public tick(tick: number) {
        this.reloadTime = this.tank.reloadTime;
        super.tick(tick);
    }
}
