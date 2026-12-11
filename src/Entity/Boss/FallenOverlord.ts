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
import Barrel from "../Tank/Barrel";
import TankDefinitions from "../../Const/TankDefinitions";
import AbstractBoss from "./AbstractBoss";

import { Tank } from "../../Const/Enums";
import { AIState } from "../AI";

/**
 * Class which represents the boss "FallenOverlord"
 */
export default class FallenOverlord extends AbstractBoss {
    public constructor(game: GameServer) {
        super(game);

        this.nameData.values.name = "Fallen Overlord";

        // New Fallen Overlord: max 12 large drones, spawns 4 per ~12 seconds.
        // Boss reloadTime is 15 * 0.914^7 ~= 8 ticks, so reload 37.5 ~= 300 ticks = 12s per barrel.
        // Barrels are staggered by delay so drones trickle out instead of bursting.
        TankDefinitions[Tank.Overlord].barrels.forEach((barrelDefinition, i) => {
            const def = Object.assign({}, barrelDefinition, { droneCount: 3, reload: 37.5, delay: i * 0.25 });
            // Boss has no statLevels (cameraData undefined -> 0 pts), so
            // damagePerTick = 7 * damage = 14, health = 2 * health = 50:
            // Necromancer-grade damage / high penetration for the 12 large drones.
            def.bullet = Object.assign({}, def.bullet, { sizeRatio: 1.0, speed: 1.7, damage: 3.5, health: 50 });
            this.barrels.push(new Barrel(this, def));
        });

        this.scale(Math.pow(1.01, 75 - 1)); // Level 75 size
    }

    public tick(tick: number) {
        super.tick(tick);

        if (this.ai.state !== AIState.possessed) {
            this.positionData.angle += this.ai.passiveRotation;
        }
    }
}
