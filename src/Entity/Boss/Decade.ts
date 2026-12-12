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

import { Color } from "../../Const/Enums";
import { AIState } from "../AI";

/**
 * Class which represents the boss "Decade" (10th Anniversary pack).
 *
 * Pack definition: 10-sided body (size 67, color 7 = shiny green),
 * 5 minion spawner barrels at 72-degree intervals, each spawning
 * 2 minions (10 total) cycling through Twin / Machine Gun / Sniper /
 * Flank Guard / Destroyer / Smasher / Tri-Angle / Overseer variants,
 * plus a central auto turret. The converted tank definition (ID 81)
 * collapses the minion variants into a single minion type, so the boss
 * reuses those barrels directly. Boss has no statLevels in code
 * (0 pts) while the pack assumes 7, so bullet fields compensate like
 * FallenOverlord: damage x4, health x6.25, speed x2.05.
 */
export default class Decade extends AbstractBoss {
    public constructor(game: GameServer) {
        super(game);

        this.nameData.values.name = "Decade";
        this.styleData.values.color = Color.Shiny;
        this.physicsData.values.sides = 10;

        TankDefinitions[81]!.barrels.forEach((barrelDefinition) => {
            const def = Object.assign({}, barrelDefinition, { delay: 0 });
            def.bullet = Object.assign({}, def.bullet, {
                speed: def.bullet.speed * 2.05,
                damage: def.bullet.damage * 4,
                health: def.bullet.health * 6.25
            });
            this.barrels.push(new Barrel(this, def));
        });

        this.scale(Math.pow(1.01, 75 - 1) * (67 / 50)); // Level 75 size, pack body size 67
    }

    public tick(tick: number) {
        super.tick(tick);

        if (this.ai.state !== AIState.possessed) {
            this.positionData.angle += this.ai.passiveRotation;
        }
    }
}
