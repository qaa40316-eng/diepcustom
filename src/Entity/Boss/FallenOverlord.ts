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

        // Custom_Pack Fallen Overlord: 4 barrels x numDrones 3 = 12 drones,
        // reloadMultiplier 20, damageMultiplier 0.7, penetrationMultiplier 6,
        // speedMultiplier 0.72, statLevels 7. Boss has no statLevels in code
        // (0 pts), so fields compensate: damage x4, health x6.25, speed x2.05.
        // Actual drone: damagePerTick 19.6, health 75.
        TankDefinitions[Tank.Overlord].barrels.forEach((barrelDefinition) => {
            const def = Object.assign({}, barrelDefinition, { droneCount: 3, reload: 20, delay: 0 });
            def.bullet = Object.assign({}, def.bullet, { sizeRatio: 1.0, speed: 1.476, damage: 2.8, health: 37.5 });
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
